package expo.modules.proximityble

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.util.Log
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Raw BLE transport for the BCX protocol. It only moves bytes; the handshake,
 * encryption and message logic live in TypeScript (src/protocol) so Android and iOS
 * share one implementation of the protocol.
 *
 * Roles on one phone, simultaneously:
 *  - Peripheral: GATT server with RX (write) + TX (notify), advertising SERVICE_UUID + token.
 *  - Central:    scanner for SERVICE_UUID; GATT client when the app decides to connect.
 *
 * A "link" is identified by linkId = "c:<address>" (we are central) or "p:<address>"
 * (we are peripheral, the remote connected to our server).
 */
@SuppressLint("MissingPermission") // permissions are checked in JS before start() is called
class BleTransport(
  private val context: Context,
  private val emit: (event: String, body: Map<String, Any?>) -> Unit,
) {
  companion object {
    private const val TAG = "ProximityBle"
    val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    private const val REQUESTED_MTU = 247
    private const val CONNECT_TIMEOUT_MS = 12_000L
    private const val SEND_TIMEOUT_MS = 5_000L
    private const val DEVICE_REPORT_INTERVAL_MS = 250L
    private const val IOS_NAME_PREFIX = "bx"
  }

  data class Config(val service: UUID, val rx: UUID, val tx: UUID, val token: ByteArray)

  private val main = Handler(Looper.getMainLooper())
  private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?
  private val adapter: BluetoothAdapter? get() = manager?.adapter

  private var config: Config? = null
  private var server: BluetoothGattServer? = null
  private var txCharacteristic: BluetoothGattCharacteristic? = null
  private var advertising = false
  private var scanning = false
  private var startCallback: ((String?) -> Unit)? = null

  // --- peripheral-side state ---
  private val serverMtu = ConcurrentHashMap<String, Int>()
  private val subscribed = ConcurrentHashMap<String, BluetoothDevice>()
  private val pendingNotify = ConcurrentHashMap<String, (String?) -> Unit>()

  // --- central-side state ---
  private class ClientLink(val gatt: BluetoothGatt) {
    var mtu = 23
    var rx: BluetoothGattCharacteristic? = null
    var up = false
    var onUp: ((String?) -> Unit)? = null
    var pendingWrite: ((String?) -> Unit)? = null
  }
  private val clients = ConcurrentHashMap<String, ClientLink>()
  private val lastReported = ConcurrentHashMap<String, Long>()

  // ------------------------------------------------------------------ state

  fun adapterState(): Map<String, Any?> {
    val a = adapter
    val enabled = a != null && a.isEnabled
    return mapOf(
      "supported" to (a != null && context.packageManager.hasSystemFeature("android.hardware.bluetooth_le")),
      "enabled" to enabled,
      "advertiseSupported" to (a != null && enabled && a.bluetoothLeAdvertiser != null && a.isMultipleAdvertisementSupported),
    )
  }

  // ------------------------------------------------------------------ start / stop

  /** Opens the GATT server, then advertises, then scans. cb(null) on success or cb(errorCode). */
  fun start(cfg: Config, cb: (String?) -> Unit) {
    main.post {
      stopInternal()
      val a = adapter
      if (a == null) return@post cb("UNSUPPORTED")
      if (!a.isEnabled) return@post cb("BLUETOOTH_OFF")
      config = cfg
      if (!openServer(cfg)) {
        // Can't be a peripheral; still try to be a central so we can connect to others.
        log("GATT server unavailable, central-only mode")
        startScan(cfg)
        return@post cb(if (scanning) null else "SCAN_FAILED")
      }
      startCallback = cb // completed in onServiceAdded -> startAdvertising
    }
  }

  fun stop() = main.post { stopInternal() }

  private fun stopInternal() {
    stopScan()
    stopAdvertising()
    clients.values.forEach { runCatching { it.gatt.disconnect(); it.gatt.close() } }
    clients.clear()
    pendingNotify.values.forEach { it("STOPPED") }
    pendingNotify.clear()
    subscribed.keys.forEach { emitLinkDown("p:$it", "stopped") }
    subscribed.clear()
    serverMtu.clear()
    runCatching { server?.clearServices(); server?.close() }
    server = null
    txCharacteristic = null
    lastReported.clear()
    config = null
  }

  // ------------------------------------------------------------------ peripheral: GATT server

  private fun openServer(cfg: Config): Boolean {
    val s = manager?.openGattServer(context, serverCallback) ?: return false
    val service = BluetoothGattService(cfg.service, BluetoothGattService.SERVICE_TYPE_PRIMARY)
    val rx = BluetoothGattCharacteristic(
      cfg.rx,
      BluetoothGattCharacteristic.PROPERTY_WRITE,
      BluetoothGattCharacteristic.PERMISSION_WRITE,
    )
    val tx = BluetoothGattCharacteristic(
      cfg.tx,
      BluetoothGattCharacteristic.PROPERTY_NOTIFY,
      BluetoothGattCharacteristic.PERMISSION_READ,
    )
    tx.addDescriptor(
      BluetoothGattDescriptor(
        CCCD_UUID,
        BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
      ),
    )
    service.addCharacteristic(rx)
    service.addCharacteristic(tx)
    server = s
    txCharacteristic = tx
    if (!s.addService(service)) {
      runCatching { s.close() }
      server = null
      return false
    }
    return true
  }

  private val serverCallback = object : BluetoothGattServerCallback() {
    override fun onServiceAdded(status: Int, service: BluetoothGattService) {
      main.post {
        val cfg = config ?: return@post
        val cb = startCallback
        startCallback = null
        if (status != BluetoothGatt.GATT_SUCCESS) {
          log("addService failed: $status")
          startScan(cfg)
          cb?.invoke(if (scanning) null else "SCAN_FAILED")
          return@post
        }
        startAdvertising(cfg)
        startScan(cfg)
        cb?.invoke(if (scanning) null else "SCAN_FAILED")
      }
    }

    override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
      // Note: Android also reports our own outgoing client connections here; a link only
      // counts as "up" once the remote central subscribes to TX (see onDescriptorWriteRequest).
      if (newState == BluetoothProfile.STATE_DISCONNECTED) {
        serverMtu.remove(device.address)
        pendingNotify.remove(device.address)?.invoke("DISCONNECTED")
        if (subscribed.remove(device.address) != null) emitLinkDown("p:${device.address}", "disconnected")
      }
    }

    override fun onMtuChanged(device: BluetoothDevice, mtu: Int) {
      serverMtu[device.address] = mtu
    }

    override fun onCharacteristicWriteRequest(
      device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic,
      preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?,
    ) {
      val cfg = config
      val ok = cfg != null && characteristic.uuid == cfg.rx && !preparedWrite && offset == 0 && value != null
      if (responseNeeded) {
        server?.sendResponse(
          device, requestId,
          if (ok) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED,
          0, null,
        )
      }
      if (ok) emitData("p:${device.address}", value!!)
    }

    override fun onDescriptorWriteRequest(
      device: BluetoothDevice, requestId: Int, descriptor: BluetoothGattDescriptor,
      preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?,
    ) {
      val isCccd = descriptor.uuid == CCCD_UUID && descriptor.characteristic.uuid == config?.tx
      if (responseNeeded) {
        server?.sendResponse(
          device, requestId,
          if (isCccd) BluetoothGatt.GATT_SUCCESS else BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED,
          0, null,
        )
      }
      if (!isCccd || value == null) return
      val enable = value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
      if (enable && subscribed.putIfAbsent(device.address, device) == null) {
        val mtu = serverMtu[device.address] ?: 23
        emit(
          "onLinkUp",
          mapOf("linkId" to "p:${device.address}", "role" to "peripheral", "maxChunk" to (mtu - 3)),
        )
      } else if (!enable && subscribed.remove(device.address) != null) {
        emitLinkDown("p:${device.address}", "unsubscribed")
      }
    }

    override fun onNotificationSent(device: BluetoothDevice, status: Int) {
      pendingNotify.remove(device.address)
        ?.invoke(if (status == BluetoothGatt.GATT_SUCCESS) null else "NOTIFY_FAILED_$status")
    }
  }

  // ------------------------------------------------------------------ peripheral: advertising

  private val advertiseCallback = object : AdvertiseCallback() {
    override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
      advertising = true
      emit("onAdvertising", mapOf("advertising" to true))
    }

    override fun onStartFailure(errorCode: Int) {
      advertising = false
      log("advertise failed: $errorCode")
      emit("onAdvertising", mapOf("advertising" to false, "error" to errorCode))
    }
  }

  private fun startAdvertising(cfg: Config) {
    val advertiser = adapter?.bluetoothLeAdvertiser
    if (advertiser == null) {
      emit("onAdvertising", mapOf("advertising" to false, "error" to -1))
      return
    }
    val settings = AdvertiseSettings.Builder()
      .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
      .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
      .setConnectable(true)
      .setTimeout(0)
      .build()
    // Main packet: flags (3) + 128-bit service UUID (18) = 21 of 31 bytes. No device name (privacy).
    val data = AdvertiseData.Builder()
      .addServiceUuid(ParcelUuid(cfg.service))
      .setIncludeDeviceName(false)
      .setIncludeTxPowerLevel(false)
      .build()
    // Scan response: service data keyed by the same UUID, carrying only the random token (2+16+6 = 24 bytes).
    val scanResponse = AdvertiseData.Builder()
      .addServiceData(ParcelUuid(cfg.service), cfg.token)
      .setIncludeDeviceName(false)
      .setIncludeTxPowerLevel(false)
      .build()
    runCatching { advertiser.startAdvertising(settings, data, scanResponse, advertiseCallback) }
      .onFailure { log("startAdvertising threw: ${it.message}") }
  }

  private fun stopAdvertising() {
    if (advertising) runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback) }
    advertising = false
  }

  // ------------------------------------------------------------------ central: scanning

  private val scanCallback = object : ScanCallback() {
    override fun onScanResult(callbackType: Int, result: ScanResult) = handleScan(result)

    override fun onBatchScanResults(results: MutableList<ScanResult>) = results.forEach { handleScan(it) }

    override fun onScanFailed(errorCode: Int) {
      scanning = false
      log("scan failed: $errorCode")
      emit("onScanFailed", mapOf("error" to errorCode))
    }
  }

  private fun handleScan(result: ScanResult) {
    val cfg = config ?: return
    val address = result.device.address
    val now = System.currentTimeMillis()
    val last = lastReported[address] ?: 0L
    if (now - last < DEVICE_REPORT_INTERVAL_MS) return
    val record = result.scanRecord ?: return
    // Android peers put the token in service data; iOS peers can only use the local name.
    val tokenHex = record.getServiceData(ParcelUuid(cfg.service))
      ?.takeIf { it.size == cfg.token.size }
      ?.joinToString("") { "%02x".format(it) }
      ?: record.deviceName
        ?.takeIf { it.startsWith(IOS_NAME_PREFIX) && it.length == IOS_NAME_PREFIX.length + cfg.token.size * 2 }
        ?.substring(IOS_NAME_PREFIX.length)
        ?.lowercase()
        ?.takeIf { s -> s.all { it in '0'..'9' || it in 'a'..'f' } }
      ?: return // service matched but token not received yet (scan response pending)
    lastReported[address] = now
    emit(
      "onDeviceFound",
      mapOf(
        "deviceId" to address,
        "tokenHex" to tokenHex,
        "rssi" to result.rssi,
        "txPower" to if (Build.VERSION.SDK_INT >= 26) result.txPower else null,
      ),
    )
  }

  private fun startScan(cfg: Config) {
    val scanner = adapter?.bluetoothLeScanner ?: return
    val filters = listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(cfg.service)).build())
    val settings = ScanSettings.Builder()
      .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
      .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
      .setReportDelay(0)
      .build()
    scanning = runCatching { scanner.startScan(filters, settings, scanCallback) }
      .onFailure { log("startScan threw: ${it.message}") }
      .isSuccess
  }

  private fun stopScan() {
    if (scanning) runCatching { adapter?.bluetoothLeScanner?.stopScan(scanCallback) }
    scanning = false
  }

  // ------------------------------------------------------------------ central: GATT client

  /** Connects, negotiates MTU, discovers the service and subscribes to TX. cb(maxChunk, error). */
  fun connect(address: String, cb: (Int?, String?) -> Unit) {
    main.post {
      val cfg = config ?: return@post cb(null, "NOT_STARTED")
      val a = adapter ?: return@post cb(null, "UNSUPPORTED")
      if (clients.containsKey(address)) return@post cb(null, "ALREADY_CONNECTED")
      val device = runCatching { a.getRemoteDevice(address) }.getOrNull()
        ?: return@post cb(null, "BAD_ADDRESS")
      // Scanning while connecting slows connection setup on many chipsets; resume afterwards.
      val gatt = device.connectGatt(context, false, clientCallback(address, cfg), BluetoothDevice.TRANSPORT_LE)
        ?: return@post cb(null, "CONNECT_FAILED")
      val link = ClientLink(gatt)
      var done = false
      link.onUp = { err ->
        if (!done) {
          done = true
          if (err == null) cb(link.mtu - 3, null) else cb(null, err)
        }
      }
      clients[address] = link
      main.postDelayed({
        if (!done) {
          link.onUp?.invoke("TIMEOUT")
          closeClient(address, "timeout")
        }
      }, CONNECT_TIMEOUT_MS)
    }
  }

  fun disconnect(linkId: String) = main.post {
    val (role, address) = parseLinkId(linkId) ?: return@post
    if (role == "c") {
      closeClient(address, "local")
    } else {
      subscribed[address]?.let { runCatching { server?.cancelConnection(it) } }
    }
  }

  private fun closeClient(address: String, reason: String) {
    val link = clients.remove(address) ?: return
    link.pendingWrite?.invoke("DISCONNECTED")
    link.pendingWrite = null
    runCatching { link.gatt.disconnect() }
    runCatching { link.gatt.close() }
    if (link.up) emitLinkDown("c:$address", reason) else link.onUp?.invoke("DISCONNECTED")
  }

  private fun clientCallback(address: String, cfg: Config) = object : BluetoothGattCallback() {
    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
      main.post {
        if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
          if (!gatt.requestMtu(REQUESTED_MTU)) gatt.discoverServices()
        } else {
          // 133 (GATT_ERROR) is common on Android when the remote is out of range or busy.
          closeClient(address, if (status == BluetoothGatt.GATT_SUCCESS) "disconnected" else "gatt_$status")
        }
      }
    }

    override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
      main.post {
        clients[address]?.mtu = if (status == BluetoothGatt.GATT_SUCCESS) mtu else 23
        if (!gatt.discoverServices()) closeClient(address, "discover_failed")
      }
    }

    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
      main.post {
        val link = clients[address] ?: return@post
        val service = gatt.getService(cfg.service)
        val rx = service?.getCharacteristic(cfg.rx)
        val tx = service?.getCharacteristic(cfg.tx)
        val cccd = tx?.getDescriptor(CCCD_UUID)
        if (status != BluetoothGatt.GATT_SUCCESS || rx == null || tx == null || cccd == null) {
          link.onUp?.invoke("SERVICE_NOT_FOUND")
          closeClient(address, "service_not_found")
          return@post
        }
        link.rx = rx
        gatt.setCharacteristicNotification(tx, true)
        val ok = if (Build.VERSION.SDK_INT >= 33) {
          gatt.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == BluetoothStatusCodes.SUCCESS
        } else {
          @Suppress("DEPRECATION")
          cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
          @Suppress("DEPRECATION")
          gatt.writeDescriptor(cccd)
        }
        if (!ok) closeClient(address, "subscribe_failed")
      }
    }

    override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
      main.post {
        val link = clients[address] ?: return@post
        if (status != BluetoothGatt.GATT_SUCCESS) {
          closeClient(address, "subscribe_failed_$status")
          return@post
        }
        link.up = true
        emit("onLinkUp", mapOf("linkId" to "c:$address", "role" to "central", "maxChunk" to (link.mtu - 3)))
        link.onUp?.invoke(null)
      }
    }

    // API 33+
    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
      if (characteristic.uuid == cfg.tx) emitData("c:$address", value)
    }

    // API < 33
    @Deprecated("Deprecated in Java")
    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
      if (Build.VERSION.SDK_INT < 33 && characteristic.uuid == cfg.tx) {
        @Suppress("DEPRECATION")
        characteristic.value?.let { emitData("c:$address", it.copyOf()) }
      }
    }

    override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
      main.post {
        val link = clients[address] ?: return@post
        val cb = link.pendingWrite
        link.pendingWrite = null
        cb?.invoke(if (status == BluetoothGatt.GATT_SUCCESS) null else "WRITE_FAILED_$status")
      }
    }
  }

  // ------------------------------------------------------------------ send

  /** Sends one chunk (must be <= maxChunk). One outstanding chunk per link; JS awaits each. */
  fun send(linkId: String, bytes: ByteArray, cb: (String?) -> Unit) {
    main.post {
      val (role, address) = parseLinkId(linkId) ?: return@post cb("BAD_LINK")
      var finished = false
      val once: (String?) -> Unit = { err -> if (!finished) { finished = true; cb(err) } }
      main.postDelayed({ once("SEND_TIMEOUT") }, SEND_TIMEOUT_MS)
      if (role == "c") {
        val link = clients[address]
        val rx = link?.rx
        if (link == null || !link.up || rx == null) return@post once("NOT_CONNECTED")
        if (link.pendingWrite != null) return@post once("BUSY")
        link.pendingWrite = once
        val ok = if (Build.VERSION.SDK_INT >= 33) {
          link.gatt.writeCharacteristic(rx, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) ==
            BluetoothStatusCodes.SUCCESS
        } else {
          @Suppress("DEPRECATION")
          rx.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
          @Suppress("DEPRECATION")
          rx.value = bytes
          @Suppress("DEPRECATION")
          link.gatt.writeCharacteristic(rx)
        }
        if (!ok) {
          link.pendingWrite = null
          once("WRITE_REJECTED")
        }
      } else {
        val device = subscribed[address] ?: return@post once("NOT_CONNECTED")
        val tx = txCharacteristic ?: return@post once("NOT_CONNECTED")
        val s = server ?: return@post once("NOT_CONNECTED")
        if (pendingNotify.putIfAbsent(address, once) != null) return@post once("BUSY")
        val ok = if (Build.VERSION.SDK_INT >= 33) {
          s.notifyCharacteristicChanged(device, tx, false, bytes) == BluetoothStatusCodes.SUCCESS
        } else {
          @Suppress("DEPRECATION")
          tx.value = bytes
          @Suppress("DEPRECATION")
          s.notifyCharacteristicChanged(device, tx, false)
        }
        if (!ok) {
          pendingNotify.remove(address)
          once("NOTIFY_REJECTED")
        }
      }
    }
  }

  // ------------------------------------------------------------------ helpers

  private fun parseLinkId(linkId: String): Pair<String, String>? {
    val i = linkId.indexOf(':')
    if (i != 1) return null
    val role = linkId.substring(0, 1)
    if (role != "c" && role != "p") return null
    return role to linkId.substring(2)
  }

  private fun emitData(linkId: String, bytes: ByteArray) {
    emit("onData", mapOf("linkId" to linkId, "base64" to android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)))
  }

  private fun emitLinkDown(linkId: String, reason: String) {
    emit("onLinkDown", mapOf("linkId" to linkId, "reason" to reason))
  }

  private fun log(msg: String) {
    Log.d(TAG, msg)
    emit("onLog", mapOf("message" to msg))
  }
}
