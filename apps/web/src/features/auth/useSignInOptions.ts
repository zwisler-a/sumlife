import { useEffect, useState } from 'react';
import { cachedSignInOptions, fetchSignInOptions, type SignInOptions } from './session';

/**
 * Sign-in methods the server offers (password form, Google, OIDC). Starts with the last known
 * answer on this device (default: password only) and updates once the server answered; offline
 * the cached answer stays.
 */
export function useSignInOptions(): SignInOptions {
  const [options, setOptions] = useState<SignInOptions>(cachedSignInOptions);

  useEffect(() => {
    let active = true;
    void fetchSignInOptions().then((fresh) => {
      if (active && fresh) setOptions(fresh);
    });
    return () => {
      active = false;
    };
  }, []);

  return options;
}
