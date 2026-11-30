import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ALL_COUNTRIES, type WorldCountry } from "@/data/allCountries";
import { supabase } from "@/integrations/supabase/client";

const STORAGE_KEY = "snm_display_country";

interface CurrencyContextValue {
  country: WorldCountry;
  currency: string;
  setCountryIso2: (iso2: string) => void;
  countries: WorldCountry[];
}

/**
 * USD is the base currency for every visitor. The country picker only adds a
 * local equivalent on top — we never guess a currency from the browser locale.
 */
const FALLBACK: WorldCountry =
  ALL_COUNTRIES.find((c) => c.iso2 === "US") ??
  ALL_COUNTRIES.find((c) => c.currency === "USD") ??
  ALL_COUNTRIES[0];

function savedCountry(): WorldCountry {
  if (typeof window !== "undefined") {
    const saved = window.sessionStorage.getItem(STORAGE_KEY);
    const savedMatch = saved ? ALL_COUNTRIES.find((c) => c.iso2 === saved) : undefined;
    if (savedMatch) return savedMatch;
  }
  return FALLBACK;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export const CurrencyProvider = ({ children }: { children: React.ReactNode }) => {
  const [country, setCountry] = useState<WorldCountry>(FALLBACK);

  useEffect(() => {
    setCountry(savedCountry());
    let cancelled = false;
    // Signed-in members default to the country they registered with; a manual
    // pick this session still wins. Signing out returns to the public USD default.
    const applyProfile = async (userId: string | null) => {
      if (!userId) return;
      const { data } = await supabase.from("profiles").select("country_iso3").eq("id", userId).maybeSingle();
      if (cancelled || !data?.country_iso3) return;
      if (window.sessionStorage.getItem(STORAGE_KEY)) return;
      const match = ALL_COUNTRIES.find((c) => c.iso3 === data.country_iso3!.toUpperCase());
      if (match) setCountry(match);
    };
    supabase.auth.getSession().then(({ data }) => applyProfile(data.session?.user.id ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        try { window.sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
        setCountry(FALLBACK);
      } else if (event === "SIGNED_IN") {
        setTimeout(() => applyProfile(session?.user.id ?? null), 0);
      }
    });
    return () => { cancelled = true; sub.subscription.unsubscribe(); };
  }, []);

  const setCountryIso2 = useCallback((iso2: string) => {
    const match = ALL_COUNTRIES.find((c) => c.iso2 === iso2);
    if (!match) return;
    setCountry(match);
    try {
      window.sessionStorage.setItem(STORAGE_KEY, iso2);
    } catch {
      /* storage unavailable — selection still applies for this page */
    }
  }, []);

  const value = useMemo<CurrencyContextValue>(
    () => ({ country, currency: country.currency, setCountryIso2, countries: ALL_COUNTRIES }),
    [country, setCountryIso2]
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
};

export function useDisplayCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    return {
      country: FALLBACK,
      currency: FALLBACK.currency,
      setCountryIso2: () => undefined,
      countries: ALL_COUNTRIES,
    };
  }
  return ctx;
}
