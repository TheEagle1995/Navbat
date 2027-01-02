import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, DEMO, errMsg, legalUrl, PayProvider, ProQuote, ShopDay, ShopView, SubscriptionView } from './api';
import { addDays, dateKeyOf, dayShort, durLabel, hm, minutesOf, money, moneyShort } from './lib';
import { haptic, tg } from './telegram';
import { Avatar, DayStrip, Empty, Icon, QueryError, Skeletons, useUi } from './ui';
import { Plan } from './barber';
import { getLang, t, tk } from './i18n';
import { onBack as onAndroidBack } from './native';
import { openPlaySubscriptions, playBilling, playCode, PlayProduct, playProducts, playPurchase, PlayPurchase, playRestore, recurring } from './billing';
import { openExternal } from './account';

/**
 * Pro and the team mode are not on sale yet: every way into them opens a "coming soon" sheet.
 * Set to false when Google Play subscriptions are set up and tested.
 */
export const PRO_SOON = true;

function ProSoonSheet({ close }: { close: () => void }) {
  return (
    <>
      <div className="prohero">
        <span className="badge">NAVBAT PRO</span>
        <h2>{t('Tez kunda')}</h2>
        <p>{t("Jamoa rejimi va Pro obunasi tez orada ishga tushadi. Hozircha o'z rejangiz va mijozlaringiz bilan bepul ishlayvering.")}</p>
      </div>
      <ul className="feats">
        <li><Icon name="check" />{t('Har bir ustaning kuni va tushumi bir ekranda')}</li>
        <li><Icon name="check" />{t('Ega har bir usta nomidan navbat yoza oladi')}</li>
        <li><Icon name="check" />{t('Tushum, kelmaganlar va yangi mijozlar statistikasi')}</li>
        <li><Icon name="check" />{t('Ustalarni kod orqali jamoaga taklif qilish')}</li>
      </ul>
      <button type="button" className="cta center" onClick={close}>{t('Tushunarli')}</button>
    </>
  );
}

const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Link a barber opens to join: the Mini App itself with ?join=CODE. */
function inviteLink(code: string) {
  const u = new URL(window.location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('join', code);
  return u.toString();
}

/* ====================== Pro plan ====================== */
const proOn = (shop: ShopView) => shop.pro.status === 'ACTIVE' || shop.pro.status === 'TRIALING';
const isProRequired = (e: unknown) => e instanceof ApiError && e.code === 'PRO_REQUIRED';
const fmtDate = (iso: string | null) => {
  if (!iso) return '';
  const k = dateKeyOf(iso);
  return k.slice(0, 4) === dateKeyOf(new Date()).slice(0, 4) ? dayShort(k) : `${dayShort(k)} ${k.slice(0, 4)}`;
};

function ProBanner({ shop }: { shop: ShopView }) {
  const { openSheet } = useUi();
  const p = shop.pro;
  const text =
    p.status === 'TRIALING'
      ? t('Pro sinov: {n} kun qoldi', { n: p.daysLeft })
      : p.status === 'ACTIVE'
        ? t('Pro faol, {date} gacha', { date: fmtDate(p.activeUntil) })
        : t('Pro obuna tugagan');
  const tone = p.status === 'ACTIVE' ? 'ok' : p.status === 'TRIALING' && p.daysLeft > 3 ? 'trial' : 'warn';
  return (
    <button type="button" className={`probanner ${tone}`} onClick={() => openSheet((close) => (PRO_SOON ? <ProSoonSheet close={close} /> : <SubscriptionSheet close={close} />))}>
      <span className="grow">
        <strong>{text}</strong>
        <small>{p.status === 'ACTIVE' ? t("Obunani boshqarish va to'lovlar") : t("Jamoa funksiyalarini davom ettirish uchun obunani faollashtiring")}</small>
      </span>
      <span className="probanner-cta">{p.status === 'ACTIVE' ? t("Obuna") : t("Faollashtirish")}</span>
    </button>
  );
}

/**
 * "PRO" next to the app name: the way into Pro from anywhere. Amber once the shop has Pro
 * (trial or paid). The owner goes straight to the subscription; others see what Pro gives and
 * how to get it.
 */
export function ProBadge() {
  const { openSheet } = useUi();
  const shop = useQuery({ queryKey: ['shop'], queryFn: api.shop.mine });
  const on = shop.data?.pro.status === 'ACTIVE' || shop.data?.pro.status === 'TRIALING';
  const open = () =>
    PRO_SOON
      ? openSheet((close) => <ProSoonSheet close={close} />)
      : shop.data?.role === 'owner'
      ? openSheet((close) => <SubscriptionSheet close={close} />)
      : openSheet((close) => <ProInfoSheet close={close} />);
  return (
    <button type="button" className="probadge" onClick={open} aria-label={on ? t('Navbat Pro faol') : t("Pro'ga o'tish")}>PRO</button>
  );
}

/** Pro explained for barbers who are not a shop owner: start a shop (14 days free) or ask the owner. */
function ProInfoSheet({ close }: { close: () => void }) {
  const { openSheet } = useUi();
  const shop = useQuery({ queryKey: ['shop'], queryFn: api.shop.mine });
  const member = shop.data && shop.data.role !== 'owner';
  const p = shop.data?.pro;
  return (
    <>
      <div className="prohero">
        <span className="badge">NAVBAT PRO</span>
        <h2>{t('Butun sartaroshxona bitta jadvalda')}</h2>
        <p>
          {member && p
            ? p.status === 'ACTIVE'
              ? t('Pro faol, {date} gacha', { date: fmtDate(p.activeUntil) })
              : p.status === 'TRIALING'
                ? t('Pro sinov: {n} kun qoldi', { n: p.daysLeft })
                : t('Pro obuna tugagan')
            : t('Birinchi 14 kun bepul, keyin {price} / usta / oy', { price: money(59000) })}
        </p>
      </div>
      <ul className="feats">
        <li><Icon name="check" />{t('Har bir ustaning kuni va tushumi bir ekranda')}</li>
        <li><Icon name="check" />{t('Ega har bir usta nomidan navbat yoza oladi')}</li>
        <li><Icon name="check" />{t('Tushum, kelmaganlar va yangi mijozlar statistikasi')}</li>
        <li><Icon name="check" />{t('Ustalarni kod orqali jamoaga taklif qilish')}</li>
      </ul>
      {member ? (
        <>
          <p className="muted" style={{ marginBottom: 14 }}>{t('Obunani sartaroshxona egasi boshqaradi.')}</p>
          <button type="button" className="cta center" onClick={close}>{t('Tushunarli')}</button>
        </>
      ) : (
        <div className="stack">
          <button type="button" className="cta accent center" onClick={() => { close(); openSheet((c) => <CreateShopSheet close={c} />); }}>
            {t('Sartaroshxona yaratish')} <small>· {t('14 kun bepul')}</small>
          </button>
          <button type="button" className="cta ghost center" onClick={() => { close(); openSheet((c) => <JoinSheet close={c} />); }}>{t("Kod bilan qo'shilish")}</button>
          <p className="muted small" style={{ textAlign: 'center' }}>{t("O'z rejangiz va mijozlaringiz Pro'siz ham ishlayveradi.")}</p>
        </div>
      )}
    </>
  );
}

/** Shown in place of a team feature when the shop has no active Pro. */
function Paywall({ compact = false }: { compact?: boolean }) {
  const { openSheet } = useUi();
  const shop = useQuery({ queryKey: ['shop'], queryFn: api.shop.mine });
  const owner = shop.data?.role === 'owner';
  return (
    <div className={`paywall ${compact ? 'compact' : ''}`}>
      <strong>{t("Bu Pro funksiyasi")}</strong>
      {!compact && (
        <ul>
          <li>{t("Har bir ustaning bugungi kuni bir ekranda")}</li>
          <li>{t("Tushum, kelmaganlar va yangi mijozlar statistikasi")}</li>
          <li>{t("Ustaning nomidan navbat qo'shish")}</li>
          <li>{t("Yangi ustalarni taklif qilish")}</li>
        </ul>
      )}
      <p className="muted">{t("Ustalarning o'z rejasi va mijozlari obunasiz ham ishlayveradi.")}</p>
      {PRO_SOON ? (
        <button type="button" className="cta center" onClick={() => openSheet((close) => <ProSoonSheet close={close} />)}>{t('Tez kunda')}</button>
      ) : owner ? (
        <button type="button" className="cta center" onClick={() => openSheet((close) => <SubscriptionSheet close={close} />)}>{t("Pro'ni faollashtirish")}</button>
      ) : (
        <p className="muted">{t("Obunani sartaroshxona egasi faollashtiradi.")}</p>
      )}
    </div>
  );
}

function SubscriptionSheet({ close }: { close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const sub = useQuery({ queryKey: ['subscription'], queryFn: api.subscription.get });
  const [pick, setPick] = useState<ProQuote['months']>(3);
  const [provider, setProvider] = useState<PayProvider | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState('');

  const done = () => {
    haptic('success');
    qc.invalidateQueries({ queryKey: ['shop'] });
    qc.invalidateQueries({ queryKey: ['subscription'] });
    qc.invalidateQueries({ queryKey: ['shopDay'] });
    qc.invalidateQueries({ queryKey: ['shopStats'] });
    setPending(null);
    close();
    toast(t("To'lov qabul qilindi. Pro faollashdi."));
  };

  // After the user returns from Payme, the order flips to PAID when Payme calls our server.
  useEffect(() => {
    if (!pending) return;
    let stop = false;
    const tick = async () => {
      try {
        const p = await api.subscription.payment(pending);
        if (stop) return;
        if (p.status === 'PAID') done();
        else if (p.status === 'CANCELLED') {
          setPending(null);
          setErr(t("To'lov bekor qilindi. Qayta urinib ko'rishingiz mumkin."));
        }
      } catch {
        /* retry on next tick */
      }
    };
    const timer = window.setInterval(tick, 3000);
    const vis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', vis);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', vis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  const pay = useMutation({
    mutationFn: (via: PayProvider) => api.subscription.checkout(pick, via),
    onSuccess: (r) => {
      setErr('');
      if (r.paid) return done(); // demo build
      setPending(r.paymentId);
      if (r.checkoutUrl) window.open(r.checkoutUrl, '_blank', 'noopener');
    },
    onError: (e) => setErr(errMsg(e)),
  });

  if (sub.isLoading) return <Skeletons n={3} />;
  if (sub.error || !sub.data) return <QueryError error={sub.error} retry={() => sub.refetch()} />;
  const s: SubscriptionView = sub.data;
  const chosen = s.options.find((o) => o.months === pick);
  const via: PayProvider | undefined = provider ?? s.providers[0];
  const NAMES: Record<PayProvider, string> = { PAYME: 'Payme', CLICK: 'Click' };
  const statusLine =
    s.status === 'ACTIVE' ? t('Faol, {date} gacha', { date: fmtDate(s.activeUntil) }) : s.status === 'TRIALING' ? t('Bepul sinov, {n} kun qoldi', { n: s.daysLeft }) : t('Tugagan');

  return (
    <>
      <div className="prohero">
        <span className="badge">NAVBAT PRO</span>
        <h2>{t('Butun sartaroshxona bitta jadvalda')}</h2>
        <p>{statusLine}{s.pricePerSeatUzs != null && !playBilling() ? ` · ${money(s.pricePerSeatUzs)} / ${t('usta')} / ${t('oy')}` : ''}</p>
      </div>
      <ul className="feats">
        <li><Icon name="check" />{t('Har bir ustaning kuni va tushumi bir ekranda')}</li>
        <li><Icon name="check" />{t('Ega har bir usta nomidan navbat yoza oladi')}</li>
        <li><Icon name="check" />{t('Tushum, kelmaganlar va yangi mijozlar statistikasi')}</li>
        <li><Icon name="check" />{t('Ustalarni kod orqali jamoaga taklif qilish')}</li>
      </ul>
      {!s.isOwner ? (
        <p className="muted">{t("Obunani sartaroshxona egasi boshqaradi.")}</p>
      ) : playBilling() ? (
        <PlayPlans s={s} done={done} />
      ) : (
        <>
          <fieldset>
            <legend>{t("Muddat")}{s.barbers != null ? ` · ${t('{n} usta', { n: s.barbers })}` : ''}</legend>
            <div className="plans">
              {s.options.map((o) => (
                <button key={o.months} type="button" className="plan" aria-pressed={pick === o.months} onClick={() => setPick(o.months)}>
                  <span className="plan-m">{t('{n} oy', { n: o.months })}</span>
                  <b className="num">{money(o.amountUzs)}</b>
                  <small className="num">{money(o.monthlyUzs)} / {t('oy')}</small>
                  {o.discountPct > 0 && <em>-{o.discountPct}%</em>}
                </button>
              ))}
            </div>
          </fieldset>
          {chosen && <p className="muted small">{t("{n} usta hisobidan. Muddat hozirgi obuna yoki sinov tugagan kundan boshlab qo'shiladi.", { n: chosen.seats })}</p>}
          {pending ? (
            <div className="waiting" role="status"><i aria-hidden="true" />{t("To'lov kutilmoqda. To'lovni yakunlab, ilovaga qayting.")}</div>
          ) : null}
          {err && <p className="err" role="alert">{err}</p>}
          {!via ? (
            <p className="note-box">{t("Onlayn to'lov hali ulanmagan. Naqd yoki o'tkazma orqali to'lash uchun administrator bilan bog'laning.")}</p>
          ) : (
            <>
              <fieldset>
                <legend>{t("To'lov usuli")}</legend>
                <div className="paysel">
                  {s.providers.map((p) => (
                    <button key={p} type="button" aria-pressed={via === p} onClick={() => setProvider(p)}><i aria-hidden="true" />{NAMES[p]}</button>
                  ))}
                </div>
              </fieldset>
              <button type="button" className="cta accent center" disabled={pay.isPending || !chosen} onClick={() => pay.mutate(via)}>
                {`${t("{provider} orqali to'lash", { provider: NAMES[via] })}${chosen ? `, ${money(chosen.amountUzs)}` : ''}`}
              </button>
              <p className="muted small" style={{ marginTop: 8, textAlign: 'center' }}>{t("To'lov {provider} ilovasida tasdiqlanadi", { provider: NAMES[via] })}</p>
              {DEMO && <p className="muted small" style={{ marginTop: 8 }}>{t("Demo: to'lov darhol muvaffaqiyatli bo'ladi, pul yechilmaydi.")}</p>}
            </>
          )}
          {s.payments.length > 0 && (
            <>
              <div className="grp">{t("To'lovlar")}</div>
              <div className="sum">
                {s.payments.map((p) => (
                  <div className="r" key={p.id}><span>{fmtDate(p.paidAt)}, {t('{n} oy', { n: p.months })}</span><b className="num">{p.provider === 'GOOGLE_PLAY' ? 'Google Play' : money(p.amountUzs)}</b></div>
                ))}
              </div>
            </>
          )}
          {DEMO && <DemoExpire close={close} />}
        </>
      )}
    </>
  );
}

const PLAY_LIVE = new Set(['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED']);

/** Pro through Google Play: fixed team sizes, monthly or yearly, prices from Play in the user's currency. */
function PlayPlans({ s, done }: { s: SubscriptionView; done: () => void }) {
  const play = s.play;
  const ids = play?.products.map((p) => p.productId) ?? [];
  const products = useQuery({ queryKey: ['playProducts', ids.join()], queryFn: () => playProducts(ids), enabled: !!play?.enabled, staleTime: 10 * 60_000 });
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const current = play?.current && PLAY_LIVE.has(play.current.state ?? '') ? play.current : null;
  const [pick, setPick] = useState<string>(play?.suggested ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'err' | 'info'; text: string } | null>(null);

  if (!play) return null;
  if (!play.enabled) return <p className="note-box">{t("Google Play orqali to'lov hali sozlanmagan. Keyinroq urinib ko'ring.")}</p>;
  if (products.isLoading) return <Skeletons n={2} />;
  if (products.error) return <QueryError error={products.error} retry={() => products.refetch()} />;

  const byId = new Map<string, PlayProduct>((products.data ?? []).map((p) => [p.productId, p]));
  const offerOf = (productId: string) => byId.get(productId)?.offers.find((o) => o.basePlanId === cycle && !o.offerId) ?? byId.get(productId)?.offers.find((o) => o.basePlanId === cycle);
  const tiers = play.products.filter((p) => byId.has(p.productId));
  const chosen = tiers.find((x) => x.productId === pick);
  const chosenOffer = chosen ? offerOf(chosen.productId) : undefined;
  const isCurrent = !!current && current.productId === pick;

  const report = async (list: PlayPurchase[], fromRestore: boolean) => {
    const mine = list.filter((p) => !p.accountId || p.accountId === play.accountId);
    const bought = mine.filter((p) => p.state === 'PURCHASED');
    if (bought.length) {
      for (const p of bought) {
        const productId = p.products.find((id) => ids.includes(id));
        if (productId) await api.subscription.google(productId, p.purchaseToken);
      }
      done();
      return;
    }
    if (mine.some((p) => p.state === 'PENDING')) setMsg({ kind: 'info', text: t("To'lov Google Play'da tasdiqlanishini kutmoqda. Tasdiqlangach, Pro o'zi yoqiladi.") });
    else if (fromRestore) setMsg({ kind: 'info', text: t("Bu Google hisobida Navbat Pro obunasi topilmadi.") });
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      const code = playCode(e);
      if (code === 'CANCELLED') return;
      if (code === 'ALREADY_OWNED') {
        try {
          await report(await playRestore(), true);
        } catch (e2) {
          setMsg({ kind: 'err', text: errMsg(e2) });
        }
        return;
      }
      const text =
        code === 'NETWORK' ? t("Internet aloqasini tekshiring va qayta urinib ko'ring.")
        : code === 'UNAVAILABLE' ? t("Google Play hozir ishlamayapti. Play Market yangilanganini tekshiring.")
        : code === 'ITEM_UNAVAILABLE' ? t("Bu reja hozir sotuvda yo'q.")
        : e instanceof ApiError ? errMsg(e)
        : t("Xarid amalga oshmadi. Qayta urinib ko'ring.");
      setMsg({ kind: 'err', text });
    } finally {
      setBusy(false);
    }
  };

  const buy = () =>
    run(async () => {
      if (!chosen || !chosenOffer) return;
      const list = await playPurchase({
        productId: chosen.productId,
        offerToken: chosenOffer.offerToken,
        accountId: play.accountId,
        ...(current && current.productId !== chosen.productId ? { oldPurchaseToken: current.purchaseToken } : {}),
      });
      await report(list, false);
    });
  const restore = () => run(async () => report(await playRestore(), true));
  const per = cycle === 'yearly' ? t('yil') : t('oy');
  const terms = legalUrl('/terms', getLang());
  const privacy = legalUrl('/privacy', getLang());

  return (
    <>
      {tiers.length === 0 ? (
        <p className="note-box">{t("Google Play'dan narxlarni olib bo'lmadi. Play Market'ga kirganingizni tekshiring.")}</p>
      ) : (
        <>
          <div className="paysel seg" role="radiogroup" aria-label={t("Muddat")}>
            {(['monthly', 'yearly'] as const).map((c) => (
              <button key={c} type="button" role="radio" aria-checked={cycle === c} aria-pressed={cycle === c} onClick={() => setCycle(c)}>
                {c === 'monthly' ? t('Har oy') : t('Har yil')}
              </button>
            ))}
          </div>
          <fieldset>
            <legend>{t("Jamoa hajmi")}{s.barbers != null ? ` · ${t('hozir {n} usta', { n: s.barbers })}` : ''}</legend>
            <div className="plans tiers">
              {tiers.map((x) => {
                const ph = (() => { const o = offerOf(x.productId); return o ? recurring(o) : undefined; })();
                return (
                  <button key={x.productId} type="button" className="plan" aria-pressed={pick === x.productId} disabled={!x.fits || !ph} onClick={() => setPick(x.productId)}>
                    <span className="plan-m">{t('{n} tagacha usta', { n: x.seats })}</span>
                    <b className="num">{ph?.price ?? '—'}</b>
                    <small>{ph ? `/ ${per}` : t("Sotuvda yo'q")}</small>
                    {current?.productId === x.productId ? <em>{t('Hozirgi')}</em> : !x.fits ? <em className="off">{t('Kichik')}</em> : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {msg && <p className={msg.kind === 'err' ? 'err' : 'note-box'} role={msg.kind === 'err' ? 'alert' : 'status'}>{msg.text}</p>}
          <button type="button" className="cta accent center" disabled={busy || !chosenOffer || isCurrent} onClick={buy}>
            {isCurrent ? t('Hozirgi rejangiz') : current ? t("Rejani o'zgartirish") : t("Obuna bo'lish")}
            {!isCurrent && chosenOffer ? `, ${recurring(chosenOffer)?.price ?? ''} / ${per}` : ''}
          </button>
          <p className="muted small playnote">
            {cycle === 'yearly'
              ? t("Obuna Google Play hisobingizdan to'lanadi va har yili avtomatik yangilanadi. Google Play → To'lovlar va obunalar bo'limida istalgan vaqtda bekor qilishingiz mumkin.")
              : t("Obuna Google Play hisobingizdan to'lanadi va har oy avtomatik yangilanadi. Google Play → To'lovlar va obunalar bo'limida istalgan vaqtda bekor qilishingiz mumkin.")}
          </p>
        </>
      )}
      <div className="playlinks">
        <button type="button" className="mini quiet" disabled={busy} onClick={restore}>{t('Xaridni tiklash')}</button>
        {current && <button type="button" className="mini quiet" onClick={() => openPlaySubscriptions(current.productId)}>{t('Obunani boshqarish')}</button>}
      </div>
      {(terms || privacy) && (
        <p className="muted small playnote">
          {terms && <button type="button" className="linkish" onClick={() => openExternal(terms)}>{t("Foydalanish shartlari")}</button>}
          {privacy && <button type="button" className="linkish" onClick={() => openExternal(privacy)}>{t("Maxfiylik siyosati")}</button>}
        </p>
      )}
    </>
  );
}

/** Demo build only: end the plan to see what members and owners get without Pro. */
function DemoExpire({ close }: { close: () => void }) {
  const qc = useQueryClient();
  const run = async () => {
    const { demoExpirePro } = await import('./demo');
    demoExpirePro();
    await qc.invalidateQueries();
    close();
  };
  return <button type="button" className="mini" style={{ marginTop: 12 }} onClick={run}>{t("Demo: obunani tugatish")}</button>;
}

/* ====================== entry ====================== */
export function ShopTab({ joinCode, onJoinHandled }: { joinCode?: string; onJoinHandled: () => void }) {
  const { openSheet } = useUi();
  const shop = useQuery({ queryKey: ['shop'], queryFn: api.shop.mine });
  const asked = useRef(false);

  useEffect(() => {
    if (!joinCode || asked.current || !shop.isSuccess) return;
    asked.current = true;
    if (!shop.data) openSheet((close) => (PRO_SOON ? <ProSoonSheet close={close} /> : <JoinSheet initial={joinCode} close={close} />));
    onJoinHandled();
  }, [joinCode, shop.isSuccess, shop.data, openSheet, onJoinHandled]);

  if (shop.isLoading) return <section className="pad"><Skeletons n={3} /></section>;
  if (shop.error) return <section className="pad"><QueryError error={shop.error} retry={() => shop.refetch()} /></section>;
  if (!shop.data) return <NoShop />;
  return shop.data.role === 'owner' ? <OwnerView shop={shop.data} /> : <MemberView shop={shop.data} />;
}

/* ====================== no shop yet ====================== */
function NoShop() {
  const { openSheet } = useUi();
  if (PRO_SOON) {
    return (
      <section className="pad">
        <h1 className="display">{t("Jamoa")}</h1>
        <p className="sub">{t("Bir nechta usta bitta sartaroshxonada ishlasa, egasi hammaning kunini va tushumini bir joyda ko'radi.")}</p>
        <div className="card choice">
          <Icon name="store" />
          <div className="grow">
            <strong>{t('Tez kunda')}</strong>
            <small>{t("Jamoa rejimi va Pro obunasi tez orada ishga tushadi. Hozircha o'z rejangiz va mijozlaringiz bilan bepul ishlayvering.")}</small>
          </div>
        </div>
        <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <ProSoonSheet close={close} />)}>{t("Nimalar bo'ladi?")}</button>
      </section>
    );
  }
  return (
    <section className="pad">
      <h1 className="display">{t("Jamoa")}</h1>
      <p className="sub">{t("Bir nechta usta bitta sartaroshxonada ishlasa, egasi hammaning kunini va tushumini bir joyda ko'radi.")}</p>
      <div className="card choice">
        <Icon name="store" />
        <div className="grow">
          <strong>{t("Sartaroshxonam bor")}</strong>
          <small>{t("Yarating va ustalarni kod orqali taklif qiling. Jamoa funksiyalari Pro obunada, birinchi 14 kun bepul.")}</small>
        </div>
      </div>
      <button type="button" className="cta center" onClick={() => openSheet((close) => <CreateShopSheet close={close} />)}>{t("Sartaroshxona yaratish")}</button>
      <div className="card choice" style={{ marginTop: 18 }}>
        <Icon name="users" />
        <div className="grow">
          <strong>{t("Men ustaman")}</strong>
          <small>{t("Egasi bergan kodni kiriting. Mijozlaringiz va rejangiz o'zingizda qoladi.")}</small>
        </div>
      </div>
      <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <JoinSheet close={close} />)}>{t("Kod bilan qo'shilish")}</button>
    </section>
  );
}

function CreateShopSheet({ close }: { close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const m = useMutation({
    mutationFn: () => api.shop.create({ name: name.trim(), address: address.trim() || undefined }),
    onSuccess: (s) => {
      haptic('success');
      qc.setQueryData(['shop'], s);
      qc.invalidateQueries({ queryKey: ['meBarber'] });
      close();
      toast(t("Sartaroshxona yaratildi. Endi ustalarni taklif qiling."));
    },
  });
  return (
    <>
      <h2>{t("Sartaroshxona yaratish")}</h2>
      <label className="fld"><span>{t("Nomi")}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Masalan: Usta Barbershop")} /></label>
      <label className="fld"><span>{t("Manzil (ixtiyoriy)")}</span><input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t("Ko'cha, mo'ljal")} /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2 || m.isPending} onClick={() => m.mutate()}>{t("Yaratish")}</button>
    </>
  );
}

function JoinSheet({ initial = '', close }: { initial?: string; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const [code, setCode] = useState(initial.toUpperCase());
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const m = useMutation({
    mutationFn: () => api.shop.join(clean),
    onSuccess: (s) => {
      haptic('success');
      qc.setQueryData(['shop'], s);
      close();
      toast(t("{name} jamoasiga qo'shildingiz", { name: s.name }));
    },
  });
  return (
    <>
      <h2>{t("Kod bilan qo'shilish")}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Egasi sizga ulashgan 8 belgili kodni kiriting. Mijozlaringiz, xizmatlaringiz va ish vaqtingiz o'zgarmaydi.")}</p>
      <label className="fld">
        <span>{t("Kod")}</span>
        <input className="code-in" value={code} maxLength={12} autoCapitalize="characters" autoComplete="off" onChange={(e) => setCode(e.target.value)} placeholder={t("ABCD2345")} />
      </label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={clean.length < 6 || m.isPending} onClick={() => m.mutate()}>{t("Qo'shilish")}</button>
    </>
  );
}

/* ====================== member ====================== */
function MemberView({ shop }: { shop: ShopView }) {
  const { openSheet } = useUi();
  return (
    <section className="pad">
      <h1 className="display">{shop.name}</h1>
      <p className="sub">{shop.address || shop.city}</p>
      {!proOn(shop) && (
        <p className="note-box">{t("Sartaroshxonaning Pro obunasi tugagan. O'z rejangiz va mijozlaringiz bilan ishlashda davom etasiz; jamoa funksiyalari egasi obunani yangilaganda qaytadi.")}</p>
      )}
      <div className="sect">{t("Jamoa")}</div>
      <TeamList shop={shop} />
      <button type="button" className="cta ghost center" style={{ marginTop: 16, color: 'var(--red)' }} onClick={() => openSheet((close) => <LeaveSheet shop={shop} close={close} />)}>
        {t("Sartaroshxonadan chiqish")}
      </button>
    </section>
  );
}

function LeaveSheet({ shop, close }: { shop: ShopView; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: api.shop.leave,
    onSuccess: () => {
      qc.setQueryData(['shop'], null);
      close();
      toast(t("Sartaroshxonadan chiqdingiz"));
    },
  });
  return (
    <>
      <h2>{t('{name}dan chiqasizmi?', { name: shop.name })}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Mijozlaringiz, navbatlaringiz va sozlamalaringiz o'zingizda qoladi. Egasi endi ularni ko'rmaydi.")}</p>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={m.isPending} onClick={() => m.mutate()}>{t("Chiqish")}</button>
        <button type="button" className="cta ghost center" onClick={close}>{t("Qolish")}</button>
      </div>
    </>
  );
}

function TeamList({ shop, onRemove }: { shop: ShopView; onRemove?: (id: string, name: string) => void }) {
  return (
    <div className="card">
      {shop.barbers.map((b) => (
        <div className="row-c" key={b.id}>
          <Avatar name={b.displayName} />
          <span className="grow">
            <strong>{b.displayName}{b.isMe ? t(" (siz)") : ''}</strong>
            <small>
              {b.isOwner ? t("Egasi") : t("Usta")}
              {b.ratingAvg != null ? `, ${t('{n} reyting', { n: Number(b.ratingAvg).toFixed(1) })}` : ''}
              {b.servicesCount === 0 ? t(", xizmat qo'shilmagan") : ''}
            </small>
          </span>
          {onRemove && !b.isOwner && <button type="button" className="mini" onClick={() => onRemove(b.id, b.displayName)}>{t("Chiqarish")}</button>}
        </div>
      ))}
    </div>
  );
}

/* ====================== owner ====================== */
type OwnerPane = 'day' | 'stats' | 'team';

function OwnerView({ shop }: { shop: ShopView }) {
  const [pane, setPane] = useState<OwnerPane>('day');
  const [focus, setFocus] = useState<{ id: string; name: string } | null>(null);
  if (focus) return <TeamMemberPlan id={focus.id} name={focus.name} onBack={() => setFocus(null)} />;
  return (
    <section className="pad">
      <h1 className="display">{shop.name}</h1>
      <p className="sub">{t('{n} usta', { n: shop.barbers.length })}{shop.address ? `, ${shop.address}` : ''}</p>
      <ProBanner shop={shop} />
      <div className="seg wide" role="group" aria-label={t("Bo'lim")}>
        {([['day', tk('Bugun')], ['stats', tk('Statistika')], ['team', tk('Jamoa')]] as [OwnerPane, string][]).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={pane === k} onClick={() => setPane(k)}>{t(l)}</button>
        ))}
      </div>
      {pane === 'team' ? (
        <TeamPane shop={shop} />
      ) : !proOn(shop) ? (
        <Paywall />
      ) : pane === 'day' ? (
        <ShopDayPane onOpen={(id, name) => setFocus({ id, name })} />
      ) : (
        <StatsPane />
      )}
    </section>
  );
}

function ShopDayPane({ onOpen }: { onOpen: (id: string, name: string) => void }) {
  const today = dateKeyOf(new Date());
  const [date, setDate] = useState(today);
  const day = useQuery({ queryKey: ['shopDay', date], queryFn: () => api.shop.day(date), refetchInterval: 60_000 });
  const [now, setNow] = useState(() => minutesOf(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(minutesOf(new Date())), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const isToday = date === today;

  const all = day.data?.barbers.flatMap((b) => b.working) ?? [];
  const START = all.length ? Math.floor(Math.min(...all.map((r) => r.start)) / 60) * 60 : 540;
  const END = all.length ? Math.ceil(Math.max(...all.map((r) => r.end)) / 60) * 60 : 1260;
  const span = Math.max(60, END - START);
  const x = (m: number) => `${((Math.min(Math.max(m, START), END) - START) / span) * 100}%`;
  const w = (a: number, b: number) => `${((Math.min(b, END) - Math.max(a, START)) / span) * 100}%`;

  return (
    <>
      <DayStrip selected={date} today={today} onSelect={setDate} />
      {day.isLoading && <Skeletons n={3} />}
      {day.error && (isProRequired(day.error) ? <Paywall /> : <QueryError error={day.error} retry={() => day.refetch()} />)}
      {day.data && (
        <>
          <div className="stats">
            <div><b className="num">{day.data.totals.count}</b><span>{t('navbat')}</span></div>
            <div><b className="num">{moneyShort(day.data.totals.incomeUzs)}</b><span>{t("so'm tushum")}</span></div>
            <div><b className="num">{day.data.totals.freeMin >= 60 ? `${Math.floor(day.data.totals.freeMin / 60)}:${String(day.data.totals.freeMin % 60).padStart(2, '0')}` : day.data.totals.freeMin}</b><span>{day.data.totals.freeMin >= 60 ? t("soat bo'sh") : t("daq bo'sh")}</span></div>
          </div>
          {day.data.barbers.length === 0 && <Empty title={t("Faol usta yo'q")}>{t("Jamoa bo'limidan ustalarni taklif qiling.")}</Empty>}
          {day.data.barbers.map((r) => (
            <BarberDayCard key={r.barber.id} row={r} isToday={isToday} now={now} x={x} w={w} start={START} end={END} onOpen={() => onOpen(r.barber.id, r.barber.displayName)} />
          ))}
        </>
      )}
    </>
  );
}

function BarberDayCard({
  row,
  isToday,
  now,
  x,
  w,
  start,
  end,
  onOpen,
}: {
  onOpen: () => void;
  row: ShopDay['barbers'][number];
  isToday: boolean;
  now: number;
  x: (m: number) => string;
  w: (a: number, b: number) => string;
  start: number;
  end: number;
}) {
  const live = row.bookings.filter((b) => b.status !== 'NO_SHOW');
  const inChair = isToday ? live.find((b) => b.status === 'IN_PROGRESS') : undefined;
  const next = isToday ? live.find((b) => (b.status === 'CONFIRMED' || b.status === 'PENDING') && b.startMin >= now - 5) : undefined;
  const off = row.working.length === 0;
  let status: { text: string; tone: '' | 'busy' | 'free' | 'off' };
  if (off) status = { text: t("Dam olish kuni"), tone: 'off' };
  else if (!isToday) status = { text: t('{n} navbat', { n: row.summary.count }), tone: '' };
  else if (inChair) status = { text: t('Stulda, {time} gacha', { time: hm(inChair.endMin) }), tone: 'busy' };
  else if (next && next.startMin - now <= 10) status = { text: t('{time} da mijoz', { time: hm(next.startMin) }), tone: 'busy' };
  else if (row.working.some((r) => r.start <= now && now < r.end)) status = { text: next ? t("Bo'sh, keyingisi {time}", { time: hm(next.startMin) }) : t("Bo'sh"), tone: 'free' };
  else if (row.working.some((r) => r.start > now) && row.working.some((r) => r.end <= now)) status = { text: t("Tanaffus"), tone: 'off' };
  else status = { text: t("Ish vaqtidan tashqari"), tone: 'off' };

  return (
    <button type="button" className="scard" onClick={onOpen} aria-label={t('{name} kunini ochish', { name: row.barber.displayName })}>
      <div className="scard-top">
        <strong>{row.barber.displayName}</strong>
        <span className={`pill ${status.tone}`}>{status.text}</span>
      </div>
      {!off && (
        <div className="tbar" role="img" aria-label={`${row.barber.displayName}: ${t('{n} navbat', { n: row.summary.count })}, ${durLabel(row.freeMin)} ${t("bo'sh")}`}>
          {row.working.map((r) => <i key={`w${r.start}`} className="work" style={{ left: x(r.start), width: w(r.start, r.end) }} />)}
          {row.bookings.map((b) => (
            <i
              key={b.id}
              className={`seg-bk ${b.status === "COMPLETED" ? "done" : b.status === "IN_PROGRESS" ? "prog" : b.status === "NO_SHOW" ? "miss" : ""}`}
              style={{ left: x(b.startMin), width: w(b.startMin, b.endMin) }}
              title={`${hm(b.startMin)} ${b.customer}, ${b.service}`}
            />
          ))}
          {isToday && now > start && now < end && <i className="nowmark" style={{ left: x(now) }} />}
        </div>
      )}
      {!off && (
        <div className="tbar-scale num" aria-hidden="true"><span>{hm(start)}</span><span>{hm(end)}</span></div>
      )}
      {!off && <div className="scard-foot">
        <span><b className="num">{row.summary.count}</b> {t('navbat')}</span>
        <span><b className="num">{num(row.summary.incomeUzs)}</b> {t("so'm")}</span>
        <span><b className="num">{durLabel(row.freeMin)}</b> {t("bo'sh")}</span>
        {row.summary.noShow > 0 && <span className="bad"><b className="num">{row.summary.noShow}</b> {t('kelmadi')}</span>}
      </div>}
    </button>
  );
}

/** The owner works one team member's day: same plan screen, bookings go into that barber's calendar. */
function TeamMemberPlan({ id, name, onBack }: { id: string; name: string; onBack: () => void }) {
  const qc = useQueryClient();
  const self = useQuery({ queryKey: ['meBarber', id], queryFn: () => api.barber.self(id) });
  const back = () => {
    qc.invalidateQueries({ queryKey: ['shopDay'] });
    onBack();
  };
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => onAndroidBack(() => (backRef.current(), true)), []);
  return (
    <>
      <div className="pad" style={{ paddingBottom: 0 }}>
        <button type="button" className="back" onClick={back}><Icon name="back" className="sm" />{t('Sartaroshxona')}</button>
        <p className="scope-note">{t("Siz {name} rejasida ishlayapsiz. Qo'shgan navbatlaringiz uning kalendariga tushadi va unga xabar boradi.", { name })}</p>
      </div>
      {self.isLoading && <section className="pad"><Skeletons n={3} /></section>}
      {self.error && <section className="pad">{isProRequired(self.error) ? <Paywall /> : <QueryError error={self.error} retry={() => self.refetch()} />}</section>}
      {self.data && <Plan me={self.data} asBarberId={id} />}
    </>
  );
}

const PERIODS: { label: string; days: number }[] = [
  { label: tk("Bugun"), days: 1 },
  { label: tk("7 kun"), days: 7 },
  { label: tk("30 kun"), days: 30 },
];

function StatsPane() {
  const today = dateKeyOf(new Date());
  const [p, setP] = useState(1);
  const from = addDays(today, -(PERIODS[p].days - 1));
  const st = useQuery({ queryKey: ['shopStats', from, today], queryFn: () => api.shop.stats(from, today) });
  const max = Math.max(1, ...(st.data?.barbers.map((b) => b.incomeUzs) ?? [1]));
  const tot = st.data?.totals;
  return (
    <>
      <div className="chips" style={{ marginBottom: 14 }}>
        {PERIODS.map((x, i) => (
          <button key={x.label} type="button" className="chip" aria-pressed={p === i} onClick={() => setP(i)}>{t(x.label)}</button>
        ))}
      </div>
      <p className="muted" style={{ marginTop: -6, marginBottom: 12 }}>
        {PERIODS[p].days === 1 ? dayShort(today) : `${dayShort(from)} – ${dayShort(today)}`}. {t('Tushum faqat tugagan navbatlardan.')}
      </p>
      {st.isLoading && <Skeletons n={3} />}
      {st.error && (isProRequired(st.error) ? <Paywall /> : <QueryError error={st.error} retry={() => st.refetch()} />)}
      {tot && st.data && (
        <>
          <div className="kpis">
            <div className="kpi main"><span>{t("Tushum")}</span><b className="num">{num(tot.incomeUzs)}</b><small>{t("so'm")}</small></div>
            <div className="kpi"><span>{t("Tugagan")}</span><b className="num">{tot.completed}</b></div>
            <div className="kpi"><span>{t("O'rtacha chek")}</span><b className="num">{num(tot.avgTicketUzs)}</b></div>
            <div className="kpi"><span>{t("Kelmagan")}</span><b className="num">{tot.booked ? pct(tot.noShow / tot.booked) : '0%'}</b></div>
            <div className="kpi"><span>{t("Yangi mijoz")}</span><b className="num">{tot.newCustomers}</b></div>
          </div>
          <div className="sect">{t("Ustalar")}</div>
          {st.data.barbers.map((r) => (
            <div className="srow" key={r.barber.id}>
              <div className="srow-top">
                <strong>{r.barber.displayName}</strong>
                <b className="num">{money(r.incomeUzs)}</b>
              </div>
              <div className="sbar"><i style={{ width: `${(r.incomeUzs / max) * 100}%` }} /></div>
              <small className="muted">
                {t('{done} ta tugagan, {noshow} kelmagan, online {online}, {fresh} yangi mijoz', { done: r.completed, noshow: r.booked ? pct(r.noShow / r.booked) : '0%', online: pct(r.onlineShare), fresh: r.newCustomers })}
                {r.barber.ratingAvg != null ? `, ${t('{n} reyting', { n: Number(r.barber.ratingAvg).toFixed(1) })}` : ''}
              </small>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function TeamPane({ shop }: { shop: ShopView }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const code = shop.inviteCode;
  const rotate = useMutation({
    mutationFn: api.shop.rotateInvite,
    onSuccess: (s) => {
      qc.setQueryData(['shop'], s);
      toast(t("Yangi kod tayyor. Eski havola endi ishlamaydi."));
    },
    onError: (e) => toast(errMsg(e)),
  });
  const share = () => {
    if (!code) return;
    const text = t("{name} jamoasiga qo'shiling. Kod: {code}", { name: shop.name, code });
    const url = `https://t.me/share/url?url=${encodeURIComponent(inviteLink(code))}&text=${encodeURIComponent(text)}`;
    const w = tg();
    if (w?.openTelegramLink) w.openTelegramLink(url);
    else window.open(url, '_blank', 'noopener');
  };
  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast(t("Kod nusxalandi"));
    } catch {
      toast(t('Kod: {code}', { code }));
    }
  };
  const askRemove = (id: string, name: string) =>
    openSheet((close) => <RemoveSheet id={id} name={name} close={close} />);

  return (
    <>
      {!proOn(shop) && <Paywall compact />}
      <div className="invite" aria-disabled={!proOn(shop)} style={proOn(shop) ? undefined : { opacity: 0.55 }}>
        <small>{t("Ustalarni taklif qilish kodi")}</small>
        {code ? <b className="code">{code}</b> : <b className="code muted">{t("yo'q")}</b>}
        <div className="invite-acts">
          <button type="button" className="cta center" disabled={!code} onClick={share}><Icon name="share" className="sm" />{t('Telegramda ulashish')}</button>
          <div className="row2">
            <button type="button" className="mini" disabled={!code} onClick={copy}>{t("Nusxa olish")}</button>
            <button type="button" className="mini" disabled={rotate.isPending} onClick={() => rotate.mutate()}>{code ? t("Yangi kod") : t("Kod yaratish")}</button>
          </div>
        </div>
      </div>
      <p className="note"><Icon name="bell" className="sm" /><span>{t("Usta havolani ochsa yoki kodni kiritsa, jamoaga qo'shiladi. Kodni almashtirsangiz, eski havola ishlamay qoladi.")}</span></p>
      <div className="sect">{t("Jamoa")}</div>
      <TeamList shop={shop} onRemove={askRemove} />
    </>
  );
}

function RemoveSheet({ id, name, close }: { id: string; name: string; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.shop.removeBarber(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shop'] });
      qc.invalidateQueries({ queryKey: ['shopDay'] });
      qc.invalidateQueries({ queryKey: ['shopStats'] });
      close();
      toast(t('{name} jamoadan chiqarildi', { name }));
    },
  });
  return (
    <>
      <h2>{t('{name}ni jamoadan chiqarasizmi?', { name })}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Uning profili, mijozlari va navbatlari o'zida qoladi. Siz endi uning rejasi va tushumini ko'rmaysiz.")}</p>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={m.isPending} onClick={() => m.mutate()}>{t("Chiqarish")}</button>
        <button type="button" className="cta ghost center" onClick={close}>{t("Bekor qilish")}</button>
      </div>
    </>
  );
}

