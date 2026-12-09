import { LANGS, Lang, setLang, t, tk, useLang } from './i18n';
import { setThemePref, ThemePref, useTheme, useThemePref } from './theme';
import { Icon } from './ui';

/**
 * Language and theme choices as native selects: on Android they open the system picker,
 * which is large and accessible and needs no sheet (the sign-in screens have none).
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

const THEMES: { code: ThemePref; label: string }[] = [
  { code: 'system', label: tk('Telefondagidek') },
  { code: 'light', label: tk("Yorug'") },
  { code: 'dark', label: tk('Tungi') },
];

export function ThemeSelect({ variant = 'pill' }: { variant?: 'pill' | 'row' }) {
  const pref = useThemePref();
  const theme = useTheme();
  const select = (
    <select className="lang-select" value={pref} onChange={(e) => setThemePref(e.target.value as ThemePref)} aria-label={t('Mavzu')}>
      {THEMES.map((o) => (
        <option key={o.code} value={o.code}>
          {t(o.label)}
        </option>
      ))}
    </select>
  );
  if (variant === 'row')
    return (
      <label className="account-row lang-row">
        <Icon name={theme === 'dark' ? 'moon' : 'sun'} className="sm" />
        <span className="grow">
          <strong>{t('Mavzu')}</strong>
          <small>{t("Yorug' yoki tungi ko'rinish")}</small>
        </span>
        {select}
      </label>
    );
  return (
    <label className="lang-pill icon-pill" title={t('Mavzu')}>
      <Icon name={theme === 'dark' ? 'moon' : 'sun'} className="sm" />
      {select}
    </label>
  );
}
