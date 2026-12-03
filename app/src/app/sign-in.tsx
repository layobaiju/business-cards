import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Field, styles } from '../components/ui';
import { api, ApiError, OfflineError } from '../api/client';
import { useApp } from '../state/appStore';
import { colors, space } from '../theme/theme';
import { googleSignInAvailable, signInWithGoogle } from '../auth/google';
import { reportError } from '../telemetry/telemetry';
import { isStrongPassword, looksLikePhone, PASSWORD_RULES } from '../model/password';

/** Sign up with name, email, phone and password; sign in with email or phone + password. */
export default function SignIn() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();

  const afterSignIn = async () => {
    await useApp.getState().signedIn();
    router.replace(useApp.getState().profile ? '/' : '/profile');
  };

  const run = async (fn: () => Promise<unknown>) => {
    setError(undefined);
    setBusy(true);
    try {
      if ((await fn()) === false) return; // e.g. Google account picker cancelled
      await afterSignIn();
    } catch (e) {
      if (e instanceof OfflineError) setError('No internet connection. Signing in needs internet once; exchanging cards works offline.');
      else if (e instanceof ApiError) setError(e.message);
      else {
        setError(e instanceof Error ? e.message : String(e));
        reportError(e, { where: 'signIn', mode });
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const errs: Record<string, string> = {};
    if (mode === 'register') {
      if (!name.trim()) errs.name = 'Enter your full name.';
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = 'Enter a valid email address.';
      if (!looksLikePhone(phone)) errs.phone = 'Enter a valid phone number.';
      if (!isStrongPassword(password)) errs.password = 'The password does not meet all the rules below.';
      else if (confirm !== password) errs.confirm = 'Passwords do not match.';
    } else {
      if (!login.trim()) errs.login = 'Enter your email or phone number.';
      if (!password) errs.password = 'Enter your password.';
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    void run(() =>
      mode === 'register'
        ? api.register({ name: name.trim(), email: email.trim(), phone: phone.trim(), password })
        : api.login(login.trim(), password),
    );
  };

  const switchMode = () => {
    setError(undefined);
    setErrors({});
    setPassword('');
    setConfirm('');
    setMode(mode === 'login' ? 'register' : 'login');
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={[styles.content, { flexGrow: 1, justifyContent: 'center' }]} keyboardShouldPersistTaps="handled">
          <Text style={styles.h1}>{mode === 'login' ? 'Welcome back' : 'Create your account'}</Text>
          <Text style={[styles.muted, { marginBottom: space(6), marginTop: space(1) }]}>
            Exchange business cards by bringing two phones together.
          </Text>

          {googleSignInAvailable ? (
            <>
              <Button title="Continue with Google" onPress={() => void run(signInWithGoogle)} loading={busy} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), marginVertical: space(5) }}>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
                <Text style={styles.muted}>or</Text>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
              </View>
            </>
          ) : null}

          {mode === 'register' ? (
            <>
              <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" error={errors.name} />
              <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={errors.email} />
              <Field label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="+91 98765 43210" error={errors.phone} />
            </>
          ) : (
            <Field label="Email or phone number" value={login} onChangeText={setLogin} autoCapitalize="none" autoComplete="username" error={errors.login} />
          )}

          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoComplete={mode === 'login' ? 'password' : 'new-password'}
            error={errors.password}
          />
          {mode === 'register' ? (
            <>
              <View style={{ marginTop: -space(2), marginBottom: space(4), gap: 2 }}>
                {PASSWORD_RULES.map((r) => {
                  const ok = r.test(password);
                  return (
                    <Text key={r.label} style={{ color: ok ? colors.success : colors.muted, fontSize: 13 }}>
                      {ok ? '✓' : '○'} {r.label}
                    </Text>
                  );
                })}
              </View>
              <Field label="Confirm password" value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize="none" autoComplete="new-password" error={errors.confirm} />
            </>
          ) : null}

          {error ? <Text style={[styles.error, { marginBottom: space(3) }]}>{error}</Text> : null}
          <Button title={mode === 'login' ? 'Sign in' : 'Create account'} onPress={submit} loading={busy} />
          <View style={{ height: space(3) }} />
          <Button variant="ghost" title={mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'} onPress={switchMode} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
