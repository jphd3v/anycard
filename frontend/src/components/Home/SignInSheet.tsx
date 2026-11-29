import { useEffect } from "react";
import { SignIn } from "./SignIn";
import { useAccount } from "../../session/AccountContext";
import { Sheet } from "./Sheet";
import { t } from "../../i18n";

/**
 * Sign-in and the family code, over the sheet that asked for them; once
 * this browser plays as a family member, it returns to that sheet.
 */
export function SignInSheet({
  done,
  onClose,
}: {
  done: boolean;
  onClose: () => void;
}) {
  const account = useAccount();
  useEffect(() => {
    if (done) onClose();
  }, [done, onClose]);

  return (
    <Sheet
      title={t("Play with family")}
      subtitle={t("Sign in once, then join your family with its code.")}
      onClose={onClose}
      testId="sign-in-sheet"
    >
      <SignIn {...account} />
    </Sheet>
  );
}
