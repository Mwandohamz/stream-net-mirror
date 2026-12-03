import { useState, useEffect, useRef, useCallback } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Check, X, Phone, ChevronDown, ArrowLeft } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { SUPPORTED_COUNTRIES, DEFAULT_COUNTRY, type Country } from "@/data/countries";
import { useFxRates } from "@/hooks/useFxRates";
import { useActiveConf, type ProviderConf } from "@/hooks/useActiveConf";
import { usePaymentStatus } from "@/hooks/usePaymentStatus";
import { initiateDeposit, predictProvider, expireDeposit } from "@/lib/pawapay";
import { formatCurrencyAmount, roundForCurrency } from "@/lib/currency";
import { supabase } from "@/integrations/supabase/client";

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (depositId: string) => void;
  onFailure: (depositId: string, reason: string) => void;
  userName: string;
  userEmail: string;
  promoCode?: string;
  discountPercent?: number;
  /** Plan price in USD (after any promo discount). Prices come from the admin dashboard. */
  priceUsd: number | null;
  planId?: string;
  /** True when the customer ticked the terms box on the checkout page. */
  termsAccepted?: boolean;
  /** Registered country (ISO3); preselected when it is a supported payment country. */
  defaultCountryIso3?: string | null;
}


type Step = 1 | 2 | 3;

const STEP_LABELS = ["Country & Price", "Phone & Pay", "Payment"];

export default function PaymentModal({ isOpen, onClose, onSuccess, onFailure, userName, userEmail, promoCode, discountPercent = 0, priceUsd, planId, termsAccepted, defaultCountryIso3 }: PaymentModalProps) {
  const [step, setStep] = useState<Step>(1);
  const [country, setCountry] = useState<Country>(DEFAULT_COUNTRY);
  const appliedDefault = useRef<string | null>(null);
  // The registered country is the checkout default whenever it can be paid from;
  // anything else falls back to the usual default.
  const defaultCountryForProfile = () =>
    SUPPORTED_COUNTRIES.find((c) => c.iso3 === defaultCountryIso3?.toUpperCase()) ?? DEFAULT_COUNTRY;
  useEffect(() => {
    const iso3 = defaultCountryIso3?.toUpperCase();
    if (!iso3 || appliedDefault.current === iso3) return;
    const match = SUPPORTED_COUNTRIES.find((c) => c.iso3 === iso3);
    if (match) { appliedDefault.current = iso3; setCountry(match); }
  }, [defaultCountryIso3]);
  const [selectedProvider, setSelectedProvider] = useState<ProviderConf | null>(null);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [depositId, setDepositId] = useState<string | null>(null);
  const [depositError, setDepositError] = useState<string | null>(null);
  const [countryDropdownOpen, setCountryDropdownOpen] = useState(false);
  const [showRevival, setShowRevival] = useState(false);

  // Auto-detect provider state
  const [detecting, setDetecting] = useState(false);
  const [detectionFailed, setDetectionFailed] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { convertFromUSD, rateFor, loading: ratesLoading } = useFxRates();
  const { providers, loading: providersLoading } = useActiveConf(step >= 2 ? country.iso3 : "");
  const paymentResult = usePaymentStatus(step === 3 ? depositId : null);

  const usdAmount = priceUsd;
  const localAmount = priceUsd === null ? null : convertFromUSD(priceUsd, country.currency);
  const fxRate = rateFor(country.currency);

  // Handle payment result: show the success receipt briefly, then continue once.
  const successFiredRef = useRef(false);
  const finishSuccess = () => {
    if (successFiredRef.current || !depositId) return;
    successFiredRef.current = true;
    resetModal();
    onSuccess(depositId);
  };
  useEffect(() => {
    if (paymentResult.status !== "COMPLETED") return;
    const timer = window.setTimeout(finishSuccess, 6000);
    return () => window.clearTimeout(timer);
  }, [paymentResult.status]);
  useEffect(() => {
    // The mobile money prompt only lives for 10 minutes — record the expiry so
    // the admin dashboard shows why the payment never completed.
    if (paymentResult.status === "TIMEOUT" && depositId) {
      void expireDeposit(depositId).catch(() => undefined);
      onFailure(depositId, "Payment window expired after 10 minutes");
    }
  }, [paymentResult.status]);


  // Revival timer
  useEffect(() => {
    if (step === 3 && selectedProvider?.pinPromptRevivable) {
      const t = setTimeout(() => setShowRevival(true), 12000);
      return () => clearTimeout(t);
    }
  }, [step, selectedProvider]);

  const resetModal = () => {
    setStep(1);
    setCountry(defaultCountryForProfile());
    setSelectedProvider(null);
    setPhoneNumber("");
    setPhoneError("");
    setDepositId(null);
    setDepositError(null);
    setShowRevival(false);
    setDetecting(false);
    setDetectionFailed(false);
  };

  // Debounced auto-detect provider
  const handlePhoneChange = useCallback((value: string) => {
    const digits = value.replace(/\D/g, "");
    setPhoneNumber(digits);
    setPhoneError("");
    setSelectedProvider(null);
    setDetectionFailed(false);

    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (digits.length >= 4) {
      setDetecting(true);
      debounceRef.current = setTimeout(async () => {
        const fullNumber = country.prefix.replace("+", "") + digits;
        try {
          const result = await predictProvider(fullNumber);
          if (result?.correspondent) {
            const match = providers.find((p) => p.correspondentId === result.correspondent);
            if (match && match.status === "OPERATIONAL") {
              setSelectedProvider(match);
              setDetecting(false);
              return;
            }
          }
          setDetectionFailed(true);
          setDetecting(false);
        } catch {
          setDetectionFailed(true);
          setDetecting(false);
        }
      }, 500);
    } else {
      setDetecting(false);
    }
  }, [country.prefix, providers]);

  const handlePay = async () => {
    if (!selectedProvider || !localAmount) return;

    const id = crypto.randomUUID();
    setDepositId(id);
    setDepositError(null);
    setStep(3);

    const fullPhone = country.prefix.replace("+", "") + phoneNumber;
    const amount = roundForCurrency(localAmount, country.currency);

    const numAmount = parseFloat(amount);
    const min = parseFloat(selectedProvider.minAmount);
    const max = parseFloat(selectedProvider.maxAmount);
    if (numAmount < min || numAmount > max) {
      setDepositError(`Amount must be between ${selectedProvider.minAmount} and ${selectedProvider.maxAmount} ${country.currency}`);
      return;
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();

      const result = await initiateDeposit({
        depositId: id,
        amount,
        currency: country.currency,
        phoneNumber: fullPhone,
        provider: selectedProvider.correspondentId,
        name: userName,
        email: userEmail,
        country: country.iso3,
        promoCode: promoCode || undefined,
        discountApplied: discountPercent || 0,
        planId,
        userId: session?.user?.id,
        amountUsd: priceUsd ?? undefined,
        fxRate: fxRate ?? undefined,
        termsAccepted,

      });

      if (result?.status === "REJECTED") {
        setDepositError(result?.failureReason?.failureMessage ?? "Payment was rejected. Please try again.");
      } else if (result?.status === "DUPLICATE_IGNORED") {
        setDepositError("This payment reference was already used. Please close and try again.");
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "An error occurred. Please try again.";
      setDepositError(msg);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) { if (paymentResult.status === "COMPLETED") { finishSuccess(); return; } resetModal(); onClose(); } }}>
      <DialogContent className="sm:max-w-md p-0 gap-0 bg-card border-border overflow-hidden max-h-[90vh] overflow-y-auto">
        {/* Progress bar */}
        <div className="flex gap-1 p-4 pb-0">
          {STEP_LABELS.map((label, i) => (
            <div key={i} className="flex-1 flex flex-col items-center gap-1">
              <div className={`h-1 w-full rounded-full transition-colors ${i + 1 <= step ? "bg-primary" : "bg-muted"}`} />
              <span className={`text-[10px] ${i + 1 <= step ? "text-primary" : "text-muted-foreground/50"}`}>{label}</span>
            </div>
          ))}
        </div>

        <div className="p-6 pt-4">
          <AnimatePresence mode="wait">
            {/* STEP 1: Country + Price */}
            {step === 1 && (
              <motion.div key="s1" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-4">
                <div className="text-center space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {ratesLoading ? "Loading rates..." : usdAmount ? `≈ $${usdAmount.toFixed(2)} USD` : ""}
                  </p>
                  <p className="text-4xl font-bold text-foreground netflix-title">
                    {localAmount !== null ? formatCurrencyAmount(localAmount, country.currency) : "..."}
                  </p>
                  {country.currency !== "USD" && (
                    <p className="text-xs text-muted-foreground">Converted at today's exchange rate</p>
                  )}
                  <p className="text-xs text-muted-foreground">Unlimited streaming access</p>
                </div>

                {/* Country selector */}
                <div>
                  <Label className="text-foreground text-sm mb-2 block">Select Your Country</Label>
                  <div className="relative">
                    <button
                      onClick={() => setCountryDropdownOpen(!countryDropdownOpen)}
                      className="w-full flex items-center justify-between p-3 rounded-lg border border-border bg-secondary text-foreground text-sm"
                    >
                      <span>{country.flag} {country.name} ({country.currency})</span>
                      <ChevronDown size={16} className={`text-muted-foreground transition-transform ${countryDropdownOpen ? "rotate-180" : ""}`} />
                    </button>
                    {countryDropdownOpen && (
                      <div className="absolute z-50 w-full mt-1 bg-card border border-border rounded-lg shadow-lg max-h-60 overflow-y-auto">
                        {SUPPORTED_COUNTRIES.map((c) => (
                          <button
                            key={c.iso3}
                            onClick={() => { setCountry(c); setCountryDropdownOpen(false); setSelectedProvider(null); }}
                            className={`w-full text-left px-3 py-2 text-sm hover:bg-muted transition-colors ${c.iso3 === country.iso3 ? "bg-primary/10 text-primary" : "text-foreground"}`}
                          >
                            {c.flag} {c.name} ({c.currency})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <Button onClick={() => setStep(2)} className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/80 font-semibold">
                  Continue
                </Button>
              </motion.div>
            )}

            {/* STEP 2: Phone + Provider */}
            {step === 2 && (
              <motion.div key="s2" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-4">
                <button onClick={() => { setStep(1); setSelectedProvider(null); setPhoneNumber(""); setDetectionFailed(false); }} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                  <ArrowLeft size={14} /> Back
                </button>

                <div>
                  <Label className="text-foreground text-sm mb-2 block">Phone Number</Label>
                  <div className="flex gap-2">
                    <div className="flex items-center gap-1.5 px-3 bg-secondary border border-border rounded-lg text-sm text-muted-foreground min-w-fit">
                      <span>{country.flag}</span>
                      <span>{country.prefix}</span>
                    </div>
                    <div className="relative flex-1">
                      <Phone size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={phoneNumber}
                        onChange={(e) => handlePhoneChange(e.target.value)}
                        placeholder="Phone number"
                        className="pl-9 bg-secondary border-border text-foreground"
                        type="tel"
                      />
                    </div>
                  </div>
                  {phoneError && <p className="text-xs text-destructive mt-1">{phoneError}</p>}
                </div>

                {/* Provider detection status */}
                {detecting && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 size={14} className="animate-spin text-primary" />
                    <span>Detecting provider...</span>
                  </div>
                )}

                {selectedProvider && !detecting && (
                  <div className="flex items-center gap-2 bg-green-500/10 border border-green-500/20 rounded-lg p-3">
                    <Check size={16} className="text-green-500" />
                    {selectedProvider.logo && (
                      <img src={selectedProvider.logo} alt={selectedProvider.displayName} className="w-6 h-6 rounded object-contain bg-white p-0.5" />
                    )}
                    <span className="text-sm text-foreground font-medium">{selectedProvider.displayName}</span>
                  </div>
                )}

                {/* Fallback provider dropdown */}
                {detectionFailed && !detecting && !selectedProvider && (
                  <div className="space-y-2">
                    <Label className="text-foreground text-xs">Select your provider manually</Label>
                    {providersLoading ? (
                      <div className="flex items-center gap-2 py-2">
                        <Loader2 size={14} className="animate-spin text-primary" />
                        <span className="text-xs text-muted-foreground">Loading providers...</span>
                      </div>
                    ) : (
                      <div className="grid gap-2">
                        {providers.map((p) => {
                          const disabled = p.status === "CLOSED";
                          const selected = selectedProvider?.correspondentId === p.correspondentId;
                          return (
                            <button
                              key={p.correspondentId}
                              disabled={disabled}
                              onClick={() => setSelectedProvider(p)}
                              className={`flex items-center gap-3 p-2.5 rounded-lg border-2 transition-all text-left ${
                                disabled
                                  ? "border-border bg-muted/30 opacity-50 cursor-not-allowed"
                                  : selected
                                  ? "border-primary bg-primary/10"
                                  : "border-border bg-secondary hover:border-muted-foreground/30"
                              }`}
                            >
                              {p.logo ? (
                                <img src={p.logo} alt={p.displayName} className="w-6 h-6 rounded object-contain bg-white p-0.5" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
                              ) : (
                                <div className="w-6 h-6 rounded bg-muted flex items-center justify-center text-[10px] font-bold text-muted-foreground">
                                  {p.displayName.charAt(0)}
                                </div>
                              )}
                              <span className="text-sm text-foreground">{p.displayName}</span>
                              {selected && <Check size={14} className="text-primary ml-auto" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Summary */}
                <div className="bg-muted/30 rounded-lg p-3 space-y-1.5">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Amount</span>
                    <span className="text-foreground font-medium">{localAmount !== null ? formatCurrencyAmount(localAmount, country.currency) : "..."}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Country</span>
                    <span className="text-foreground font-medium">{country.flag} {country.name}</span>
                  </div>
                  {selectedProvider && (
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Provider</span>
                      <span className="text-foreground font-medium">{selectedProvider.displayName}</span>
                    </div>
                  )}
                </div>

                <Button
                  onClick={handlePay}
                  disabled={phoneNumber.length < 6 || !selectedProvider}
                  className="w-full h-12 bg-primary text-primary-foreground hover:bg-primary/80 font-semibold text-base"
                >
                  Pay {localAmount !== null ? formatCurrencyAmount(localAmount, country.currency) : "..."} Now
                </Button>
              </motion.div>
            )}

            {/* STEP 3: Processing / Result */}
            {step === 3 && (
              <motion.div key="s3" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="space-y-4 text-center">
                {/* SUCCESS */}
                {paymentResult.status === "COMPLETED" && (
                  <>
                    <div className="relative mx-auto h-24 w-24">
                      <span className="absolute inset-0 animate-ping rounded-full bg-green-500/25" />
                      <div className="relative flex h-24 w-24 items-center justify-center rounded-full bg-green-500 shadow-[0_0_40px_rgba(34,197,94,0.5)]">
                        <Check size={48} strokeWidth={3} className="text-background" />
                      </div>
                    </div>
                    <div>
                      <h3 className="text-2xl font-bold text-foreground">Payment Successful!</h3>
                      <p className="text-sm text-muted-foreground">Your access is now unlocked.</p>
                    </div>
                    <div className="space-y-2 rounded-xl border border-border bg-card/70 p-4 text-left text-sm">
                      <p className="font-semibold text-foreground">Payment receipt</p>
                      {[
                        ["Amount paid", localAmount !== null ? formatCurrencyAmount(localAmount, country.currency) : "—"],
                        ["Paid with", selectedProvider?.displayName ?? "—"],
                        ["Reference", paymentResult.data?.providerTransactionId ?? depositId ?? "—"],
                        ["Date", new Date().toLocaleString()],
                      ].map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-3"><span className="text-muted-foreground">{k}</span><span className="break-all text-right font-medium text-foreground">{v}</span></div>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 rounded-lg border border-green-500/30 bg-green-500/10 p-3 text-left text-xs text-foreground">
                      <Check size={16} className="shrink-0 text-green-500" /> Your account has been updated and the payment recorded.
                    </div>
                    <Button onClick={finishSuccess} className="h-12 w-full streaming-play-surface font-semibold text-primary-foreground">
                      Start Watching
                    </Button>
                  </>
                )}

                {/* FAILED / TIMEOUT */}
                {(paymentResult.status === "FAILED" || paymentResult.status === "TIMEOUT" || depositError) && (
                  <>
                    <div className="w-16 h-16 rounded-full bg-destructive/20 border-2 border-destructive flex items-center justify-center mx-auto">
                      <X size={32} className="text-destructive" />
                    </div>
                    <h3 className="netflix-title text-2xl text-foreground">
                      {paymentResult.status === "TIMEOUT" ? "PAYMENT EXPIRED" : "PAYMENT FAILED"}
                    </h3>
                    {paymentResult.status === "TIMEOUT" && (
                      <p className="text-xs text-muted-foreground">
                        The 10 minute payment window closed before the prompt was approved. Nothing was charged — start again when you are ready.
                      </p>
                    )}

                    <p className="text-sm text-muted-foreground">
                      {depositError ?? paymentResult.error ?? "Something went wrong."}
                    </p>
                    <Button onClick={() => { setStep(2); setDepositId(null); setDepositError(null); }} variant="outline" className="w-full">
                      Try Again
                    </Button>
                  </>
                )}

                {/* PENDING */}
                {paymentResult.status === "PENDING" && !depositError && (
                  <>
                    <Loader2 size={40} className="text-primary animate-spin mx-auto" />
                    <h3 className="netflix-title text-xl text-foreground">AWAITING PAYMENT</h3>
                    <p className="text-sm text-muted-foreground">
                      Please check your phone and enter your mobile money PIN to complete the payment.
                    </p>
                    {selectedProvider?.nameDisplayedToCustomer && (
                      <p className="text-xs text-muted-foreground">
                        The payment will appear from: <strong>{selectedProvider.nameDisplayedToCustomer}</strong>
                      </p>
                    )}
                    {selectedProvider?.pinPrompt === "MANUAL" && selectedProvider.pinPromptInstructions && selectedProvider.pinPromptInstructions.length > 0 && (
                      <div className="bg-muted/30 rounded-lg p-3 text-left">
                        <p className="text-xs font-medium text-foreground mb-1">USSD Instructions:</p>
                        <ol className="text-xs text-muted-foreground space-y-0.5 list-decimal list-inside">
                          {selectedProvider.pinPromptInstructions.map((inst, i) => (
                            <li key={i}>{inst}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                    {showRevival && selectedProvider?.revivalInstructions && selectedProvider.revivalInstructions.length > 0 && (
                      <div className="bg-primary/5 border border-primary/20 rounded-lg p-3 text-left">
                        <p className="text-xs font-medium text-primary mb-1">Didn't get the prompt? Try:</p>
                        <ol className="text-xs text-muted-foreground space-y-0.5 list-decimal list-inside">
                          {selectedProvider.revivalInstructions.map((inst, i) => (
                            <li key={i}>{inst}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Footer */}
        <div className="px-6 pb-4 pt-0 text-center">
          <p className="text-[10px] text-muted-foreground/40">Powered by pawaPay · Secure mobile money payments</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
