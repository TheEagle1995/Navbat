import { LANGS, Lang, setLang, t, useLang } from './i18n';
import { Icon } from './ui';

/**
 * Language choice as a native select: on Android it opens the system picker, which is large,
 * accessible and needs no sheet (the sign-in screens have none).
 */
export function LangSelect({ variant = 'pill' }: { variant?: 'pill' | 'row' }) {
  const lang = useLang();
  const select = (
    <select className="lang-select" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label={t('Til')}>
      {LANGS.map((l) => (
        <option key={l.code} value={l.code}>
          {l.label}
        </option>
      ))}
    </select>
  );
  if (variant === 'row')
    return (
      <label className="account-row lang-row">
        <Icon name="globe" className="sm" />
        <span className="grow">
          <strong>{t('Til')}</strong>
          <small>{t('Ilova, eslatmalar va SMS shu tilda')}</small>
        </span>
        {select}
      </label>
    );
  return (
    <label className="lang-pill">
      <Icon name="globe" className="sm" />
      {select}
    </label>
  );
}
