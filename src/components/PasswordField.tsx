import { useId, useState } from 'react';

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  /** Mostra a régua de força (para senhas novas). */
  showStrength?: boolean;
  required?: boolean;
  id?: string;
  className?: string;
  labelAside?: React.ReactNode;
};

const strengthOf = (value: string) => {
  if (!value) return null;
  if (value.length < 8) return { level: 0, label: 'Curta demais: use 8 ou mais caracteres' };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
  if (value.length >= 12 && kinds >= 3) return { level: 3, label: 'Forte' };
  if (value.length >= 10 || kinds >= 3) return { level: 2, label: 'Boa' };
  return { level: 1, label: 'Fraca: misture letras, números e símbolos' };
};

/** Campo de senha com botão de mostrar/ocultar e, opcionalmente, indicação de força. */
const PasswordField = ({
  label,
  value,
  onChange,
  autoComplete,
  showStrength = false,
  required = true,
  id,
  className = 'vesk-field',
  labelAside,
}: Props) => {
  const autoId = useId();
  const inputId = id ?? `pw-${autoId}`;
  const [visible, setVisible] = useState(false);
  const strength = showStrength ? strengthOf(value) : null;

  return (
    <div className={className}>
      <div className="pw-label-row">
        <label htmlFor={inputId}>{label}</label>
        {labelAside}
      </div>
      <div className="pw-input-wrap">
        <input
          id={inputId}
          type={visible ? 'text' : 'password'}
          required={required}
          minLength={autoComplete === 'new-password' ? 8 : undefined}
          maxLength={128}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={strength ? `${inputId}-strength` : undefined}
        />
        <button
          type="button"
          className="pw-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
          aria-pressed={visible}
        >
          <i className={`ti ${visible ? 'ti-eye-off' : 'ti-eye'}`} aria-hidden="true" />
        </button>
      </div>
      {strength ? (
        <div className="pw-strength" data-level={strength.level} id={`${inputId}-strength`} aria-live="polite">
          <span className="pw-strength-bar" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="pw-strength-label">{strength.label}</span>
        </div>
      ) : null}
    </div>
  );
};

export default PasswordField;
