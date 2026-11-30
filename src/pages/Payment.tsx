import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { motion } from "framer-motion";
import { ArrowLeft, Mail, User, Shield, Tag, Check, Loader2 } from "lucide-react";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import PaymentModal from "@/components/PaymentModal";
import TermsDialog from "@/components/TermsDialog";
import { usePricing } from "@/hooks/usePricing";
import { usePlans, planIntervalLabel } from "@/hooks/usePlans";
import { useProfile } from "@/hooks/useProfile";
import { useMembership } from "@/hooks/useMembership";
import CurrencySelector from "@/components/CurrencySelector";
import { formatUsd } from "@/lib/currency";
import { supabase } from "@/integrations/supabase/client";
import { reportPurchase } from "@/lib/metaPurchase";
import LogoShowcase from "@/components/LogoShowcase";

const Payment = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const planIdParam = searchParams.get("plan");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [promoCode, setPromoCode] = useState("");
  const [promoValid, setPromoValid] = useState<null | boolean>(null);
  const [promoDiscount, setPromoDiscount] = useState(0);
  const [promoChecking, setPromoChecking] = useState(false);
  const [termsOk, setTermsOk] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState(planIdParam || "");

  const { profile } = useProfile();
  const { plans } = usePlans();
  const { plan: defaultPlan, currency, formatPrice, loading } = usePricing();
  const { isMember, renewsOn, state } = useMembership();

  // An account always comes first — nobody can reach checkout as a visitor.
  useEffect(() => {
    if (state === "guest") {
      navigate(`/signup?next=${encodeURIComponent(`/payment${planIdParam ? `?plan=${planIdParam}` : ""}`)}`, { replace: true });
    }
  }, [state, navigate, planIdParam]);

  useEffect(() => {
    if (selectedPlanId || plans.length === 0) return;
    const monthly = plans.find((candidate) => candidate.interval === "month" && candidate.interval_count === 1);
    setSelectedPlanId((monthly ?? plans[0]).id);
  }, [plans, selectedPlanId]);

  const plan = plans.find((candidate) => candidate.id === selectedPlanId) || defaultPlan;
  const priceUsd = plan ? Number(plan.price_usd) : null;
  const discountedUsd = priceUsd !== null && promoValid ? priceUsd * (1 - promoDiscount / 100) : priceUsd;

  useEffect(() => {
    if (profile) {
      setName((prev) => prev || profile.full_name || "");
      setEmail((prev) => prev || profile.email || "");
    }
  }, [profile]);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const isValid = name.trim().length >= 2 && emailValid && priceUsd !== null && termsOk;


  const validatePromo = async () => {
    if (!promoCode.trim()) return;
    setPromoChecking(true);
    const { data } = await supabase.rpc("validate_promo_code" as any, {
      _promo_code: promoCode.trim().toUpperCase(),
    });

    const inf = Array.isArray(data) ? (data[0] as any) : null;
    if (inf) {
      setPromoValid(true);
      setPromoDiscount(inf.discount_percent);
    } else {
      setPromoValid(false);
      setPromoDiscount(0);
    }
    setPromoChecking(false);
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="pt-24 pb-16 container mx-auto px-4 flex items-center justify-center min-h-screen">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md"
        >
          <button onClick={() => navigate("/")} className="flex items-center gap-1 text-muted-foreground hover:text-foreground text-sm mb-6 transition-colors">
            <ArrowLeft size={16} /> Back to Home
          </button>

          <Card className="bg-card border-border">
            <CardHeader className="text-center">
              <div className="mx-auto mb-2 flex justify-center"><LogoShowcase size="md" /></div>
              <CardTitle className="netflix-title text-3xl text-foreground">GET STARTED</CardTitle>
              <CardDescription className="text-muted-foreground">
                Enter your details to proceed to payment
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {plans.length > 0 && (
                <div className="space-y-2">
                  <Label className="text-sm text-foreground">Choose a plan</Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {plans.map((availablePlan) => {
                      const selected = availablePlan.id === plan?.id;
                      return (
                        <Button
                          key={availablePlan.id}
                          type="button"
                          variant="outline"
                          onClick={() => setSelectedPlanId(availablePlan.id)}
                          className={`h-auto min-h-16 items-start justify-between gap-2 px-3 py-2 text-left ${selected ? "border-primary bg-primary/10" : "border-border bg-secondary/40"}`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-foreground">{availablePlan.name}</span>
                            <span className="block text-xs text-muted-foreground">{planIntervalLabel(availablePlan)}</span>
                          </span>
                          <span className="shrink-0 text-sm font-semibold text-primary">{formatPrice(Number(availablePlan.price_usd))}</span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Price display */}
              <div className="bg-primary/10 border border-primary/20 rounded-lg p-4 text-center">
                <p className="text-sm text-muted-foreground">{plan?.name ?? "Plan"} · Total Amount</p>
                <div className="flex items-baseline justify-center gap-2 flex-wrap">
                  {promoValid && priceUsd !== null && (
                    <span className="text-muted-foreground line-through text-base">
                      {formatPrice(priceUsd)}
                    </span>
                  )}
                  <span className="netflix-title text-4xl text-primary">
                    {loading || discountedUsd === null ? "..." : formatPrice(discountedUsd)}
                  </span>
                </div>
                {discountedUsd !== null && currency !== "USD" && (
                  <p className="text-xs text-muted-foreground mt-1">≈ {formatUsd(discountedUsd)} charged at today&apos;s rate</p>
                )}
                <p className="text-xs text-muted-foreground mt-1">
                  {plan ? planIntervalLabel(plan) : ""}
                  {promoValid ? <span className="text-primary font-semibold"> · {promoDiscount}% promo applied</span> : null}
                </p>
                <div className="mt-3 flex justify-center">
                  <CurrencySelector />
                </div>
              </div>

              {isMember && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-foreground">
                  Your membership is active
                  {renewsOn ? ` until ${renewsOn.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : ""}.
                  Paying now extends it — or{" "}
                  <button type="button" onClick={() => navigate("/dashboard")} className="underline font-semibold">
                    go to your dashboard
                  </button>
                  .
                </div>
              )}

              {/* Name */}
              <div className="space-y-2">
                <Label className="text-foreground text-sm">Full Name</Label>
                <div className="relative">
                  <User size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter your full name" className="pl-9 bg-secondary border-border text-foreground" />
                </div>
              </div>

              {/* Email */}
              <div className="space-y-2">
                <Label className="text-foreground text-sm">Email Address</Label>
                <div className="relative">
                  <Mail size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="your@email.com" className="pl-9 bg-secondary border-border text-foreground" type="email" />
                </div>
              </div>

              {/* Promo code - always visible */}
              <div className="bg-primary/5 border border-primary/20 rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-1.5">
                  <Tag size={14} className="text-primary" />
                  <Label className="text-foreground text-sm font-semibold">Have a promo code? Enter it below for a discount!</Label>
                </div>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Tag size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={promoCode}
                      onChange={(e) => { setPromoCode(e.target.value.toUpperCase()); setPromoValid(null); }}
                      placeholder="PROMO-CODE"
                      className="pl-9 bg-secondary border-border text-foreground uppercase"
                    />
                  </div>
                  <Button variant="outline" onClick={validatePromo} disabled={promoChecking || !promoCode.trim()} className="border-primary/30 text-foreground hover:bg-primary/10">
                    {promoChecking ? "..." : "Apply"}
                  </Button>
                </div>
                {promoValid === true && (
                  <p className="text-xs text-primary flex items-center gap-1"><Check size={12} /> {promoDiscount}% discount applied!</p>
                )}
                {promoValid === false && (
                  <p className="text-xs text-destructive">Invalid or expired promo code</p>
                )}
              </div>

              {/* Terms & conditions */}
              <div className="flex items-start gap-2 rounded-lg border border-border bg-secondary/40 p-3">
                <Checkbox id="terms" checked={termsOk} onCheckedChange={(v) => setTermsOk(v === true)} className="mt-0.5" />
                <Label htmlFor="terms" className="text-xs text-muted-foreground leading-relaxed font-normal">
                  I agree to the{" "}
                  <button type="button" onClick={() => setTermsOpen(true)} className="text-primary underline font-semibold">
                    Terms &amp; Conditions
                  </button>{" "}
                  and understand what StreamNetMirror provides.
                </Label>
              </div>

              <Button
                onClick={() => setModalOpen(true)}
                disabled={!isValid}
                className="w-full h-12 bg-primary text-primary-foreground hover:bg-primary/80 font-semibold text-base"
              >
                Proceed to Payment
              </Button>

              <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground/60">
                <Shield size={12} />
                <span>Secure payment · Your data is protected</span>
              </div>

              <p className="text-[10px] text-muted-foreground/40 text-center leading-relaxed">
                Payment requests expire after 10 minutes if not approved on your phone. Refunds are available within 7 days
                of purchase — contact shuvaegonera@gmail.com. Chargebacks may result in account suspension.
              </p>
            </CardContent>
          </Card>
        </motion.div>
      </div>

      <TermsDialog open={termsOpen} onOpenChange={setTermsOpen} />

      <PaymentModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSuccess={(depositId) => {
          setModalOpen(false);
          // Only reports once the payment row is completed and linked to a subscription.
          void reportPurchase(depositId);
          // Re-check membership so the dashboard opens already unlocked.
          window.dispatchEvent(new Event("membership:refresh"));
          navigate("/dashboard");
        }}
        onFailure={(depositId, reason) => {
          console.error("Payment failed:", reason);
        }}
        userName={name.trim()}
        userEmail={email.trim()}
        priceUsd={discountedUsd}
        planId={plan?.id}
        defaultCountryIso3={profile?.country_iso3}
        promoCode={promoValid ? promoCode.trim().toUpperCase() : undefined}
        discountPercent={promoValid ? promoDiscount : 0}
        termsAccepted={termsOk}
      />


      <Footer />
    </div>
  );
};

export default Payment;
