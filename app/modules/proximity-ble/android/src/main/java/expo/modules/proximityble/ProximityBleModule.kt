package expo.modules.proximityble

import android.bluetooth.BluetoothAdapter
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.LocationManager
import android.os.Build
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.UUID

class StartOptions : Record {
  @Field val serviceUuid: String = ""
  @Field val rxUuid: String = ""
  @Field val txUuid: String = ""
  @Field val tokenHex: String = ""
}

class BleException(code: String, message: String) : CodedException(code, message, null)

class ProximityBleModule : Module() {
  private var transport: BleTransport? = null
  private var stateReceiver: BroadcastReceiver? = null

  private val context: Context
    get() = appContext.reactContext ?: throw BleException("NO_CONTEXT", "React context unavailable")

  private fun transport(): BleTransport =
    transport ?: BleTransport(context) { name, body -> sendEvent(name, body) }.also { transport = it }

  override fun definition() = ModuleDefinition {
    Name("ProximityBle")

    Events("onAdapterState", "onAdvertising", "onScanFailed", "onDeviceFound", "onLinkUp", "onLinkDown", "onData", "onLog")

    OnCreate {
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
          if (intent?.action == BluetoothAdapter.ACTION_STATE_CHANGED) {
            sendEvent("onAdapterState", transport().adapterState())
          }
        }
      }
      val filter = IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED)
      if (Build.VERSION.SDK_INT >= 33) {
        context.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
      } else {
        context.registerReceiver(receiver, filter)
      }
      stateReceiver = receiver
    }

    OnDestroy {
      transport?.stop()
      stateReceiver?.let { runCatching { context.unregisterReceiver(it) } }
      stateReceiver = null
    }

    Function("getAdapterState") { transport().adapterState() }

    /** Android <= 11 only returns BLE scan results while system Location is on. */
    Function("isLocationServiceEnabled") {
      if (Build.VERSION.SDK_INT >= 31) return@Function true
      val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager?
      lm != null && (lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER))
    }

    /** Shows the system "Turn on Bluetooth?" dialog. Result arrives via onAdapterState. */
    Function("requestEnable") {
      val activity = appContext.currentActivity ?: return@Function false
      @Suppress("MissingPermission")
      runCatching { activity.startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)) }.isSuccess
    }

    AsyncFunction("start") { options: StartOptions, promise: Promise ->
      val token = runCatching { hexToBytes(options.tokenHex) }.getOrNull()
      val cfg = runCatching {
        BleTransport.Config(
          UUID.fromString(options.serviceUuid),
          UUID.fromString(options.rxUuid),
          UUID.fromString(options.txUuid),
          token!!,
        )
      }.getOrNull()
      if (cfg == null || cfg.token.isEmpty()) {
        promise.reject(BleException("BAD_OPTIONS", "Invalid start options"))
        return@AsyncFunction
      }
      transport().start(cfg) { err ->
        if (err == null) promise.resolve(transport().adapterState())
        else promise.reject(BleException(err, "BLE start failed: $err"))
      }
    }

    AsyncFunction("stop") { transport?.stop(); null }

    AsyncFunction("connect") { deviceId: String, promise: Promise ->
      transport().connect(deviceId) { maxChunk, err ->
        if (err == null) promise.resolve(mapOf("linkId" to "c:$deviceId", "maxChunk" to maxChunk))
        else promise.reject(BleException(err, "Connection failed: $err"))
      }
    }

    AsyncFunction("disconnect") { linkId: String -> transport?.disconnect(linkId); null }

    AsyncFunction("send") { linkId: String, base64: String, promise: Promise ->
      val bytes = runCatching { Base64.decode(base64, Base64.NO_WRAP) }.getOrNull()
      if (bytes == null || bytes.isEmpty()) {
        promise.reject(BleException("BAD_DATA", "Invalid payload"))
        return@AsyncFunction
      }
      transport().send(linkId, bytes) { err ->
        if (err == null) promise.resolve(null) else promise.reject(BleException(err, "Send failed: $err"))
      }
    }
  }

  private fun hexToBytes(hex: String): ByteArray {
    require(hex.length % 2 == 0 && hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' })
    return ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
  }
}
