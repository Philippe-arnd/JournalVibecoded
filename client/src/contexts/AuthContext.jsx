import { createContext, useContext, useEffect, useState } from 'react';
import { authClient } from '../lib/auth';
import { lensTrack } from '../openlens';
import { clearTimelineCache } from '../utils/entryCache';

const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const { data: session, isPending } = authClient.useSession();
  const [hasInitialized, setHasInitialized] = useState(false);
  const user = session?.user || null;
  // Opened from a password reset link.
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(() =>
    window.location.pathname === '/update-password' &&
    new URLSearchParams(window.location.search).has('token'));

  useEffect(() => {
    if (!isPending && !hasInitialized) {
        setHasInitialized(true);
    }
  }, [isPending, hasInitialized]);

  const value = {
    signUp: async (data) => {
        return authClient.signUp.email({
            email: data.email,
            password: data.password,
            name: data.options?.data?.name || data.email.split('@')[0], 
        });
    },
    signIn: async (data) => {
        const result = await authClient.signIn.email({
            email: data.email,
            password: data.password
        });
        if (!result.error) lensTrack('signed_in');
        return result;
    },
    // The local timeline cache goes with the session (utils/entryCache.js).
    signOut: async () => {
      await clearTimelineCache();
      return authClient.signOut();
    },
    // The account and all its data, for good. The local copy goes too.
    deleteAccount: async (password) => {
      const result = await authClient.deleteUser({ password });
      if (!result.error) await clearTimelineCache();
      return result;
    },
    resetPassword: async (email) => {
        // better-auth 1.7 renamed this endpoint from /forget-password to
        // /request-password-reset (forgetPassword() 404s against the current
        // server).
        return authClient.requestPasswordReset({
            email,
            // Absolute: better-auth resolves a relative path against the API's own origin.
            redirectTo: `${window.location.origin}/update-password`
        });
    },
    updateUserPassword: async (newPassword) => {
       const params = new URLSearchParams(window.location.search);
       const token = params.get('token');
       
       if (token) {
           const res = await authClient.resetPassword({
               newPassword,
               token
           });
           if (!res.error) {
               setPasswordRecoveryMode(false);
           }
           return res;
       }
       return { error: { message: "Missing reset token" } };
    },
    changePassword: async (currentPassword, newPassword) => {
       return authClient.changePassword({
           currentPassword,
           newPassword,
           revokeOtherSessions: true
       });
    },
    user,
    loading: !hasInitialized,
    passwordRecoveryMode,
  };

  return (
    <AuthContext.Provider value={value}>
      {hasInitialized ? children : null}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);