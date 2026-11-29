import { createContext, useContext } from "react";
import type { SignInProps } from "../components/Home/SignIn";

/**
 * Who this player is and how they sign in: the sign-in form's state, the
 * family they must join, and the name the family knows them by. Home, Settings
 * and the sign-in sheet read it here instead of each being handed its pieces.
 */
export type Account = SignInProps & {
  /** The name the family knows this player by; null until they join. */
  profileName: string | null;
};

export const AccountContext = createContext<Account | null>(null);

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error("useAccount needs an AccountContext provider");
  return account;
}
