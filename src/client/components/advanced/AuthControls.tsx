import { Button, type ButtonProps } from '../basic';
import './AuthControls.css';

type AuthButtonProps = Omit<ButtonProps, 'type' | 'color' | 'variant'>;

/** Provider identity stays inside a neutral, outlined authentication action. */
export function SocialAuthButton({ className, ...props }: AuthButtonProps) {
  return (
    <Button
      {...props}
      className={['keeco-social-auth-button', className].filter(Boolean).join(' ')}
      color="default"
      variant="outlined"
    />
  );
}

/** Keeps sending/countdown/loading states within the same bounded action. */
export function VerificationCodeButton({ className, ...props }: AuthButtonProps) {
  return (
    <Button
      {...props}
      className={['keeco-verification-code-button', className].filter(Boolean).join(' ')}
      color="default"
      variant="outlined"
    />
  );
}
