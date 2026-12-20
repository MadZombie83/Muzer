interface LogoProps {
  variant?: 'light' | 'dark';
  size?: 'md' | 'lg';
}

export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <img
      className="logo-mark"
      src="/muzer-icon.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

export default function Logo({ variant = 'dark', size = 'md' }: LogoProps) {
  return (
    <div className={`logo logo--${variant} logo--${size}`}>
      <LogoMark size={size === 'lg' ? 42 : 34} />
      <span className="logo__word">
        Mu<span>zer</span>
      </span>
    </div>
  );
}
