import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Field, styles } from '../components/ui';
import { api, ApiError, OfflineError } from '../api/client';
import { useApp } from '../state/appStore';
import { space } from '../theme/theme';

export default function SignIn() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    setError(undefined);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Enter a valid email address.');
    if (password.length < (mode === 'register' ? 10 : 1)) return setError('Password must be at least 10 characters.');
    setBusy(true);
    try {
      if (mode === 'login') await api.login(email.trim(), password);
      else await api.register(email.trim(), password);
      await useApp.getState().signedIn();
      router.replace(useApp.getState().profile ? '/' : '/profile');
    } catch (e) {
      if (e instanceof OfflineError) setError('No internet connection. Signing in needs internet once; exchanging cards works offline.');
      else if (e instanceof ApiError) setError(e.message);
      else setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.content, { flex: 1, justifyContent: 'center' }]}>
        <Text style={styles.h1}>{mode === 'login' ? 'Welcome back' : 'Create your account'}</Text>
        <Text style={[styles.muted, { marginBottom: space(6), marginTop: space(1) }]}>
          Exchange business cards by bringing two phones together.
        </Text>
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete={mode === 'login' ? 'password' : 'new-password'} error={error} />
        <Button title={mode === 'login' ? 'Sign in' : 'Create account'} onPress={submit} loading={busy} />
        <View style={{ height: space(3) }} />
        <Button
          variant="ghost"
          title={mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
          onPress={() => {
            setError(undefined);
            setMode(mode === 'login' ? 'register' : 'login');
          }}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
