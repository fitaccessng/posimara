
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BadgePercent,
  Check,
  CheckCircle2,
  Clock3,
  Info,
  LockKeyhole,
  ReceiptText,
  Save,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";

import { apiRequest } from "../../api.js";
import "../settings-pages.css";
import "./discount-settings.css";

const initialPolicy = {
  maxPercent: 100,
  maxAmount: 1000000000,
};

const MAX_AMOUNT = 1000000000;

const formatAmount = (value) =>
  new Intl.NumberFormat("en-NG", {
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);

export function DiscountSettingsPage() {
  const [policy, setPolicy] = useState(initialPolicy);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    apiRequest("/api/settings/discounts", {
      signal: controller.signal,
    })
      .then((saved) => {
        setPolicy({
          maxPercent: Number(saved.maxPercent),
          maxAmount: Number(saved.maxAmount),
        });
      })
      .catch((cause) => {
        if (cause.name !== "AbortError") {
          setError(
            cause.message || "Unable to load discount policy."
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, []);

  function updatePolicy(field, value) {
    setPolicy((current) => ({
      ...current,
      [field]: value,
    }));

    setMessage("");
    setError("");
  }

  async function save(event) {
    event.preventDefault();

    setError("");
    setMessage("");

    const maxPercent = Number(policy.maxPercent);
    const maxAmount = Number(policy.maxAmount);

    if (
      policy.maxPercent === "" ||
      !Number.isFinite(maxPercent) ||
      maxPercent < 0 ||
      maxPercent > 100
    ) {
      setError("Enter a valid percentage between 0 and 100.");
      return;
    }

    if (
      policy.maxAmount === "" ||
      !Number.isFinite(maxAmount) ||
      maxAmount < 0 ||
      maxAmount > MAX_AMOUNT
    ) {
      setError("Enter a valid fixed discount amount.");
      return;
    }

    setSaving(true);

    try {
      const saved = await apiRequest("/api/settings/discounts", {
        method: "PUT",
        body: JSON.stringify({
          maxPercent,
          maxAmount,
        }),
      });

      setPolicy({
        maxPercent: Number(saved.maxPercent),
        maxAmount: Number(saved.maxAmount),
      });

      setMessage(
        "Discount limits saved successfully. The server enforces these limits for new orders."
      );
    } catch (cause) {
      setError(
        cause.message || "Unable to save discount policy."
      );
    } finally {
      setSaving(false);
    }
  }

  const percentagePresets = [5, 10, 15, 20];

  const amountPresets = [1000, 5000, 10000, 25000];

  return (
    <main className="settings-page discount-settings-page min-h-screen w-full overflow-x-hidden bg-[#F7F9FC] font-sans">
      <div className="discount-settings-shell mx-auto w-full max-w-7xl px-4 py-5 sm:px-6 sm:py-8 lg:px-8">

        <div className="discount-settings-stack space-y-6 sm:space-y-7">

          {/* Back navigation */}
          <Link
            to="/pos"
            className="discount-settings-back inline-flex items-center gap-2 text-xs font-semibold text-[#718096] transition hover:text-[#20AD43]"
          >
            <ArrowLeft size={15} />
            Back to POS
          </Link>

          {/* Page header */}
          <header className="discount-settings-header flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="discount-settings-heading flex min-w-0 items-start gap-3">
              <div className="discount-settings-hero-icon flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EAF7EE] text-[#20AD43] sm:h-14 sm:w-14">
                <BadgePercent size={25} strokeWidth={1.8} />
              </div>

              <div className="discount-settings-heading-copy min-w-0">
                <div className="discount-settings-eyebrow-row mb-1.5 flex flex-wrap items-center gap-2">
                  <span className="discount-settings-eyebrow text-[10px] font-bold uppercase tracking-[0.16em] text-[#20AD43]">
                    Promotions & pricing
                  </span>

                  <span className="discount-settings-server-badge rounded-full border border-[#D9EDE0] bg-[#F0F9F2] px-2.5 py-1 text-[9px] font-bold tracking-wide text-[#168B37]">
                    SERVER ENFORCED
                  </span>
                </div>

                <h1 className="discount-settings-title text-2xl font-bold tracking-tight text-[#172B3A] sm:text-3xl">
                  Discount authority
                </h1>

                <p className="discount-settings-description mt-1.5 max-w-xl text-xs leading-5 text-[#718096] sm:text-sm">
                  Control how much your team can discount at checkout.
                  Set clear limits and keep every discount accountable.
                </p>
              </div>
            </div>
          </header>

          {/* Security notice */}
          <div className="discount-settings-notice flex items-start gap-3 rounded-2xl border border-[#DCEDE2] bg-[#F0F8F2] p-4 sm:p-5">
            <div className="discount-settings-notice-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#20AD43]">
              <ShieldCheck size={20} />
            </div>

            <div className="discount-settings-notice-copy min-w-0">
              <p className="text-xs font-bold text-[#176B35] sm:text-sm">
                Your discount policy is protected
              </p>

              <p className="mt-1 text-[11px] leading-5 text-[#52745E] sm:text-xs">
                These limits are validated by the server before an order
                is processed. Changing the interface alone cannot bypass
                the configured limits.
              </p>
            </div>
          </div>

          {/* Main content */}
          <div className="discount-settings-grid grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-12">

            {/* Discount settings form */}
            <section className="discount-settings-form-card min-w-0 overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-sm lg:col-span-8">
              <form onSubmit={save}>

                {/* Form heading */}
                <div className="discount-settings-form-heading border-b border-[#EDF1F5] p-5 sm:p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F0F7F2] text-[#20AD43]">
                      <Wallet size={18} />
                    </div>

                    <div>
                      <h2 className="text-sm font-bold text-[#172B3A] sm:text-base">
                        Checkout limits
                      </h2>

                      <p className="mt-1 text-[11px] text-[#718096] sm:text-xs">
                        Configure the maximum discount allowed per order.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="discount-settings-form-body space-y-6 p-5 sm:p-6">

                  {loading ? (
                    <div
                      className="discount-settings-loading space-y-5"
                      role="status"
                      aria-label="Loading discount settings"
                    >
                      <div className="h-28 animate-pulse rounded-xl bg-[#F4F6F8]" />
                      <div className="h-28 animate-pulse rounded-xl bg-[#F4F6F8]" />
                    </div>
                  ) : (
                    <>
                      {/* Percentage discount */}
                      <div className="discount-settings-field">
                        <div className="discount-settings-field-heading mb-3 flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="max-percent"
                            className="discount-settings-label text-xs font-semibold text-[#172B3A] sm:text-sm"
                          >
                            Maximum percentage discount
                          </label>

                          <span className="discount-settings-type-badge rounded-lg bg-[#F0F7F2] px-2.5 py-1 text-[10px] font-bold text-[#168B37]">
                            Percentage
                          </span>
                        </div>

                        <div className="discount-settings-input-wrap relative">
                          <input
                            id="max-percent"
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            required
                            value={policy.maxPercent}
                            onChange={(event) =>
                              updatePolicy(
                                "maxPercent",
                                event.target.value === ""
                                  ? ""
                                  : Number(event.target.value)
                              )
                            }
                            className="discount-settings-input discount-settings-input-percent h-14 w-full rounded-xl border border-[#E2E8F0] bg-white px-4 pr-14 text-xl font-bold text-[#172B3A] outline-none transition placeholder:text-[#A0AEC0] focus:border-[#20AD43] focus:ring-4 focus:ring-[#20AD43]/10"
                          />

                          <span className="discount-settings-input-suffix absolute right-4 top-1/2 -translate-y-1/2 text-lg font-semibold text-[#718096]">
                            %
                          </span>
                        </div>

                        <p className="discount-settings-help mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-[#8A98A8]">
                          <Info size={13} className="mt-0.5 shrink-0" />
                          Set a value between 0% and 100%. The server
                          applies this limit before calculating the order total.
                        </p>

                        <div className="discount-settings-presets mt-3 flex flex-wrap gap-2">
                          {percentagePresets.map((value) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() =>
                                updatePolicy("maxPercent", value)
                              }
                              className={`discount-settings-preset rounded-lg border px-3 py-2 text-[11px] font-semibold transition ${
                                policy.maxPercent === value
                                  ? "border-[#20AD43] bg-[#F0F7F2] text-[#168B37]"
                                  : "border-[#E5EAF0] bg-white text-[#718096] hover:border-[#20AD43]/40 hover:bg-[#F8FCF9]"
                              }`}
                            >
                              {value}%
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="discount-settings-divider border-t border-[#EDF1F5]" />

                      {/* Fixed discount */}
                      <div className="discount-settings-field">
                        <div className="discount-settings-field-heading mb-3 flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="max-amount"
                            className="discount-settings-label text-xs font-semibold text-[#172B3A] sm:text-sm"
                          >
                            Maximum fixed discount
                          </label>

                          <span className="discount-settings-type-badge is-fixed rounded-lg bg-blue-50 px-2.5 py-1 text-[10px] font-bold text-blue-600">
                            Fixed amount
                          </span>
                        </div>

                        <div className="discount-settings-input-wrap relative">
                          <span className="discount-settings-input-prefix absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-[#718096]">
                            ₦
                          </span>

                          <input
                            id="max-amount"
                            type="number"
                            min="0"
                            max={MAX_AMOUNT}
                            step="0.01"
                            required
                            value={policy.maxAmount}
                            onChange={(event) =>
                              updatePolicy(
                                "maxAmount",
                                event.target.value === ""
                                  ? ""
                                  : Number(event.target.value)
                              )
                            }
                            className="discount-settings-input discount-settings-input-amount h-14 w-full rounded-xl border border-[#E2E8F0] bg-white pl-9 pr-4 text-xl font-bold text-[#172B3A] outline-none transition focus:border-[#20AD43] focus:ring-4 focus:ring-[#20AD43]/10"
                          />
                        </div>

                        <p className="discount-settings-help mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-[#8A98A8]">
                          <Info size={13} className="mt-0.5 shrink-0" />
                          The fixed discount cannot exceed the order subtotal.
                        </p>

                        <div className="discount-settings-presets mt-3 flex flex-wrap gap-2">
                          {amountPresets.map((value) => (
                            <button
                              key={value}
                              type="button"
                              onClick={() =>
                                updatePolicy("maxAmount", value)
                              }
                              className={`discount-settings-preset rounded-lg border px-3 py-2 text-[11px] font-semibold transition ${
                                policy.maxAmount === value
                                  ? "border-[#20AD43] bg-[#F0F7F2] text-[#168B37]"
                                  : "border-[#E5EAF0] bg-white text-[#718096] hover:border-[#20AD43]/40 hover:bg-[#F8FCF9]"
                              }`}
                            >
                              ₦{formatAmount(value)}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Error feedback */}
                {error && (
                  <div
                    className="discount-settings-feedback is-error mx-5 mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-700 sm:mx-6"
                    role="alert"
                  >
                    <Info size={15} className="mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Success feedback */}
                {message && (
                  <div
                    className="discount-settings-feedback is-success mx-5 mb-4 flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-xs leading-5 text-green-800 sm:mx-6"
                    role="status"
                  >
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                    <span>{message}</span>
                  </div>
                )}

                {/* Form footer */}
                <div className="discount-settings-form-footer flex flex-col-reverse gap-3 border-t border-[#EDF1F5] bg-[#FBFCFD] p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <p className="discount-settings-footnote text-[10px] leading-5 text-[#A0AEC0]">
                    Changes apply to new orders.
                  </p>

                  <button
                    type="submit"
                    disabled={loading || saving}
                    className="discount-settings-save inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#20AD43] px-5 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-[#168B37] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                  >
                    {saving ? (
                      <>
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                        Saving changes...
                      </>
                    ) : (
                      <>
                        <Save size={15} />
                        Save discount limits
                      </>
                    )}
                  </button>
                </div>
              </form>
            </section>

            {/* Right sidebar */}
            <aside className="discount-settings-sidebar min-w-0 space-y-4 lg:col-span-4">

              {/* Policy summary */}
              <div className="discount-settings-summary overflow-hidden rounded-2xl border border-[#E5EAF0] bg-white shadow-sm">
                <div className="discount-settings-card-heading border-b border-[#EDF1F5] p-5">
                  <h3 className="text-sm font-bold text-[#172B3A]">
                    Policy summary
                  </h3>

                  <p className="mt-1 text-[11px] text-[#718096]">
                    Your current discount boundaries.
                  </p>
                </div>

                <div className="discount-settings-summary-body space-y-4 p-5">
                  <div className="discount-settings-summary-value">
                    <p className="text-[11px] font-medium text-[#718096]">
                      Maximum percentage
                    </p>

                    <p className="mt-1 text-2xl font-bold tracking-tight text-[#172B3A]">
                      {policy.maxPercent === ""
                        ? "0"
                        : `${policy.maxPercent}%`}
                    </p>
                  </div>

                  <div className="discount-settings-divider border-t border-[#EDF1F5]" />

                  <div className="discount-settings-summary-value">
                    <p className="text-[11px] font-medium text-[#718096]">
                      Maximum fixed amount
                    </p>

                    <p className="mt-1 break-words text-xl font-bold tracking-tight text-[#172B3A]">
                      ₦{formatAmount(policy.maxAmount)}
                    </p>
                  </div>

                  <div className="discount-settings-protection rounded-xl bg-[#F0F7F2] p-3">
                    <div className="flex items-center gap-2 text-[#168B37]">
                      <CheckCircle2 size={15} />

                      <span className="text-[11px] font-bold">
                        Policy protection enabled
                      </span>
                    </div>

                    <p className="mt-1 text-[10px] leading-5 text-[#52745E]">
                      The backend validates discount limits on every new order.
                    </p>
                  </div>
                </div>
              </div>

              {/* Permissions */}
              <div className="discount-settings-side-card rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-sm">
                <div className="discount-settings-side-heading flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-purple-50 text-purple-600">
                    <Users size={18} />
                  </div>

                  <div>
                    <h3 className="text-sm font-bold text-[#172B3A]">
                      Discount permissions
                    </h3>

                    <p className="mt-0.5 text-[10px] text-[#A0AEC0]">
                      Role-based access
                    </p>
                  </div>
                </div>

                <p className="mt-4 text-[11px] leading-5 text-[#718096]">
                  Only the following roles can apply discounts:
                </p>

                <div className="mt-3 space-y-2">
                  {["Owner", "Administrator", "Manager"].map((role) => (
                    <div
                      key={role}
                      className="flex items-center justify-between rounded-xl bg-[#F7F9FC] px-3 py-3"
                    >
                      <span className="text-xs font-semibold text-[#172B3A]">
                        {role}
                      </span>

                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#E6F5EA] text-[#20AD43]">
                        <Check size={14} />
                      </span>
                    </div>
                  ))}

                  <div className="flex items-center justify-between rounded-xl bg-[#F7F9FC] px-3 py-3">
                    <span className="text-xs font-medium text-[#8A98A8]">
                      Cashier
                    </span>

                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#EDF1F5] text-[#A0AEC0]">
                      <LockKeyhole size={13} />
                    </span>
                  </div>
                </div>

                <p className="mt-3 text-[10px] leading-5 text-[#A0AEC0]">
                  Cashier discount requests are rejected by the API.
                </p>
              </div>

              {/* Audit trail */}
              <div className="discount-settings-side-card rounded-2xl border border-[#E5EAF0] bg-white p-5 shadow-sm">
                <div className="discount-settings-side-heading flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                    <ReceiptText size={18} />
                  </div>

                  <div>
                    <h3 className="text-sm font-bold text-[#172B3A]">
                      Audit trail
                    </h3>

                    <p className="mt-0.5 text-[10px] text-[#A0AEC0]">
                      Order accountability
                    </p>
                  </div>
                </div>

                <p className="mt-3 text-[11px] leading-5 text-[#718096]">
                  Every discount remains linked to the saved order and the
                  staff member who applied it, giving your business a clear
                  record of discount activity.
                </p>
              </div>

            </aside>
          </div>

          {/* Footer */}
          <footer className="discount-settings-page-footer flex flex-col gap-3 border-t border-[#E5EAF0] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-[10px] text-[#A0AEC0]">
              <Clock3 size={13} />
              Manage your checkout discount policy.
            </div>

            <Link
              to="/pos"
              className="inline-flex items-center gap-2 text-xs font-semibold text-[#20AD43] transition hover:text-[#168B37]"
            >
              Return to POS terminal
              <ArrowRight size={14} />
            </Link>
          </footer>

        </div>
      </div>
    </main>
  );
}

export default DiscountSettingsPage;
