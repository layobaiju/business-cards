import Constants from 'expo-constants';
import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';
import { api } from '../api/client';

/** The OAuth "Web application" client ID from Google Cloud (app.json → extra.googleWebClientId). */
const WEB_CLIENT_ID: string = (Constants.expoConfig?.extra as { googleWebClientId?: string } | undefined)?.googleWebClientId ?? '';

export const googleSignInAvailable = WEB_CLIENT_ID.length > 0;

let configured = false;
function configure() {
  if (configured) return;
  // webClientId makes Google return an ID token whose audience the server checks.
  GoogleSignin.configure({ webClientId: WEB_CLIENT_ID });
  configured = true;
}

/** Shows the Google account picker. Returns false if the user cancelled. */
export async function signInWithGoogle(): Promise<boolean> {
  configure();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return false;
    if (!res.data.idToken) throw new Error('Google did not return an ID token (check googleWebClientId).');
    await api.googleLogin(res.data.idToken);
    return true;
  } catch (e) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.IN_PROGRESS) return false;
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new Error('Google Play services are not available on this phone.');
    }
    throw e;
  }
}

/** So the account picker appears again next time. */
export async function signOutGoogle() {
  if (!googleSignInAvailable) return;
  configure();
  await GoogleSignin.signOut().catch(() => undefined);
}
