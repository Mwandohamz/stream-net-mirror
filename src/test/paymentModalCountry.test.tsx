import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useFxRates", () => ({
  useFxRates: () => ({
    convertFromUSD: (usd: number) => usd,
    rateFor: () => 1,
    loading: false,
  }),
}));
vi.mock("@/hooks/useActiveConf", () => ({ useActiveConf: () => ({ providers: [], loading: false }) }));
vi.mock("@/hooks/usePaymentStatus", () => ({ usePaymentStatus: () => ({ status: "PENDING" }) }));
vi.mock("@/lib/pawapay", () => ({
  initiateDeposit: vi.fn(),
  predictProvider: vi.fn(),
  expireDeposit: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));

import PaymentModal from "@/components/PaymentModal";

function CheckoutHarness({ countryIso3 }: { countryIso3: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open checkout</button>
      <PaymentModal
        isOpen={open}
        onClose={() => setOpen(false)}
        onSuccess={vi.fn()}
        onFailure={vi.fn()}
        userName="Mwando"
        userEmail="member@example.com"
        priceUsd={9.99}
        defaultCountryIso3={countryIso3}
      />
    </>
  );
}

async function openAndCloseCheckout() {
  fireEvent.click(screen.getByRole("button", { name: "Open checkout" }));
  await waitFor(() => expect(screen.getByText("Select Your Country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByText("Select Your Country")).toBeNull());
}

describe("checkout country default", () => {
  it("keeps the registered country after closing and reopening checkout", async () => {
    render(<CheckoutHarness countryIso3="UGA" />);
    await openAndCloseCheckout();

    fireEvent.click(screen.getByRole("button", { name: "Open checkout" }));
    await waitFor(() => expect(screen.getByText("Select Your Country")).toBeInTheDocument());

    expect(screen.getByText(/Uganda \(UGX\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Zambia \(ZMW\)/)).toBeNull();
  });

  it("falls back to the usual default when the registered country cannot be paid from", async () => {
    render(<CheckoutHarness countryIso3="USA" />);
    await openAndCloseCheckout();

    fireEvent.click(screen.getByRole("button", { name: "Open checkout" }));
    await waitFor(() => expect(screen.getByText("Select Your Country")).toBeInTheDocument());

    expect(screen.getByText(/Zambia \(ZMW\)/)).toBeInTheDocument();
  });
});
