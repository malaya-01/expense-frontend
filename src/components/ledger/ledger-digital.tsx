"use client";

import { Fragment, useMemo, useState } from "react";
import { BookOpen, Download, Plus } from "lucide-react";
import { ModuleHeader } from "@/components/ui/module-header";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/feedback";
import { EmptyState } from "@/components/ui/page-header";
import { useToast } from "@/components/ui/toast";
import { TransactionDetailModal } from "@/components/expenses/transaction-detail-modal";
import { useTransactionModal } from "@/components/expenses/transaction-modal-provider";
import { saveTextFile } from "@/components/native/save-file";
import { useAuth } from "@/lib/auth-context";
import { summarizeTwin } from "@/lib/accounts/metrics";
import { getContainerMeta, GROUP_LABELS } from "@/lib/accounts/types-meta";
import {
  balanceWording,
  buildAccountLedger,
  buildConsolidatedLedger,
  type LedgerPeriod,
} from "@/lib/ledger/ledger";
import { cn } from "@/lib/cn";
import { formatCurrency, formatDate, todayISO } from "@/lib/format";
import { timeFromPaidAt } from "@/lib/receipts/defaults-from-parse";
import type { FinancialContainer, LedgerTransaction } from "@/types";

type PeriodId = "this-month" | "last-month" | "3-months" | "this-year" | "all";

const PERIODS: Array<{ id: PeriodId; label: string }> = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "3-months", label: "3 months" },
  { id: "this-year", label: "This year" },
  { id: "all", label: "All time" },
];

const ALL = "all";

function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function periodRange(id: PeriodId): LedgerPeriod {
  const today = new Date(`${todayISO()}T00:00:00`);
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (id) {
    case "this-month":
      return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
    case "last-month":
      return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) };
    case "3-months":
      return { from: iso(new Date(y, m - 2, 1)), to: iso(new Date(y, m + 1, 0)) };
    case "this-year":
      return { from: iso(new Date(y, 0, 1)), to: iso(new Date(y, 11, 31)) };
    default:
      return { from: null, to: null };
  }
}

function periodLabel(period: LedgerPeriod) {
  if (!period.from && !period.to) return "All time";
  return `${period.from ? formatDate(period.from) : "Start"} – ${
    period.to ? formatDate(period.to) : "Today"
  }`;
}

type Row = {
  id: string;
  time: string;
  title: string;
  detail: string;
  moneyIn: number;
  moneyOut: number;
  balance: number;
  tx: LedgerTransaction;
};

type Day = {
  date: string;
  opening: number;
  closing: number;
  moneyIn: number;
  moneyOut: number;
  rows: Row[];
};

function weekday(date: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      timeZone: "UTC",
    }).format(new Date(`${date}T12:00:00Z`));
  } catch {
    return "";
  }
}

function groupDays(
  rows: Row[],
  opening: number,
): Day[] {
  const days: Day[] = [];
  let cursor = opening;
  for (const row of rows) {
    const date = row.tx.date;
    let day = days[days.length - 1];
    if (!day || day.date !== date) {
      day = { date, opening: cursor, closing: cursor, moneyIn: 0, moneyOut: 0, rows: [] };
      days.push(day);
    }
    day.rows.push(row);
    day.moneyIn += row.moneyIn;
    day.moneyOut += row.moneyOut;
    day.closing = row.balance;
    cursor = row.balance;
  }
  return days;
}

function csvCell(value: unknown) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function LedgerDigital({
  accounts,
  transactions,
  loading,
  accountId,
  onAccount,
  onOpenBook,
}: {
  accounts: FinancialContainer[];
  transactions: LedgerTransaction[];
  loading: boolean;
  accountId: string;
  onAccount: (id: string) => void;
  onOpenBook: (year: number) => void;
}) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const { openEditTransactionModal, openTransactionModal } = useTransactionModal();
  const baseCurrency = user?.currency || "USD";
  const [periodId, setPeriodId] = useState<PeriodId>("this-month");
  const [selected, setSelected] = useState<LedgerTransaction | null>(null);
  const period = useMemo(() => periodRange(periodId), [periodId]);
  const account = accounts.find((a) => a.id === accountId) || null;
  const netWorthNow = useMemo(
    () => summarizeTwin(accounts, baseCurrency).netWorth,
    [accounts, baseCurrency],
  );

  const built = useMemo(() => {
    if (account) {
      const ledger = buildAccountLedger(account, transactions, period);
      const words = balanceWording(account);
      const rows: Row[] = ledger.entries.map((e) => ({
        id: e.tx.id,
        time: timeFromPaidAt(e.tx.paid_at),
        title: e.tx.description || e.counterparty,
        detail: e.counterparty,
        moneyIn: e.change > 0 ? e.change : 0,
        moneyOut: e.change < 0 ? -e.change : 0,
        balance: e.balanceAfter,
        tx: e.tx,
      }));
      return {
        currency: account.currency,
        opening: ledger.opening,
        closing: ledger.closing,
        moneyIn: ledger.increases,
        moneyOut: ledger.decreases,
        inLabel: words.upCol,
        outLabel: words.downCol,
        balanceLabel: words.balance,
        rows,
        days: groupDays(rows, ledger.opening),
      };
    }
    const ledger = buildConsolidatedLedger(accounts, transactions, period, netWorthNow);
    const rows: Row[] = ledger.entries.map((e) => {
      const tx = e.tx;
      const base = Number(tx.amount_base ?? tx.amount) || 0;
      const detail =
        tx.type === "transfer"
          ? `${tx.source_name || "—"} → ${tx.destination_name || "—"}`
          : [tx.category_name, tx.type === "expense" ? tx.source_name : tx.destination_name]
              .filter(Boolean)
              .join(" · ");
      return {
        id: tx.id,
        time: timeFromPaidAt(tx.paid_at),
        title: tx.description || tx.category_name || tx.merchant || "Entry",
        detail,
        moneyIn: tx.type === "income" ? base : 0,
        moneyOut: tx.type === "expense" ? base : 0,
        balance: e.worthAfter,
        tx,
      };
    });
    return {
      currency: baseCurrency,
      opening: ledger.openingWorth,
      closing: ledger.closingWorth,
      moneyIn: ledger.moneyIn,
      moneyOut: ledger.moneyOut,
      inLabel: "In",
      outLabel: "Out",
      balanceLabel: "Balance",
      rows,
      days: groupDays(rows, ledger.openingWorth),
    };
  }, [account, accounts, transactions, period, netWorthNow, baseCurrency]);

  const money = (n: number) => formatCurrency(n, built.currency);

  async function exportCsv() {
    const rows: string[][] = [
      ["Date", "Time", "Particulars", "Detail", built.inLabel, built.outLabel, built.balanceLabel],
    ];
    for (const row of built.rows) {
      rows.push([
        row.tx.date,
        row.time,
        row.title,
        row.detail,
        row.moneyIn ? row.moneyIn.toFixed(2) : "",
        row.moneyOut ? row.moneyOut.toFixed(2) : "",
        row.balance.toFixed(2),
      ]);
    }
    const name = `ledger-${account ? account.name : "all-accounts"}-${periodId}.csv`;
    try {
      const saved = await saveTextFile(
        name,
        rows.map((r) => r.map(csvCell).join(",")).join("\n"),
        "text/csv",
      );
      showToast({
        title: "Ledger exported",
        description: saved.kind === "native" ? `Saved to ${saved.path}` : saved.name,
        tone: "success",
      });
    } catch {
      showToast({ title: "Could not save the file", tone: "error" });
    }
  }

  const yearForBook = Number((period.from || todayISO()).slice(0, 4));

  return (
    <div className="mx-auto w-full max-w-[var(--ds-page-width)]">
      <ModuleHeader
        title="Ledger"
        description="Date, money in, money out, and the balance after each entry."
        actions={
          <>
            <Button variant="secondary" onClick={() => onOpenBook(yearForBook)}>
              <BookOpen size={15} />
              Book
            </Button>
            <Button variant="secondary" onClick={() => void exportCsv()} disabled={loading}>
              <Download size={15} />
              CSV
            </Button>
            <Button onClick={() => openTransactionModal()}>
              <Plus size={15} />
              Entry
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="w-[min(100%,280px)]">
          <Select
            aria-label="Account"
            value={accountId}
            onChange={(e) => onAccount(e.target.value)}
            className="h-10"
          >
            <option value={ALL}>All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {`${a.name} · ${GROUP_LABELS[getContainerMeta(a.type).group] || getContainerMeta(a.type).group}`}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex gap-1.5 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriodId(p.id)}
              className={cn(
                "shrink-0 rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors ds-focus",
                periodId === p.id
                  ? "bg-[var(--ds-gray-1000)] text-[var(--ds-primary-foreground)]"
                  : "bg-[var(--ds-background-elevated)] text-[var(--ds-gray-900)] ds-border",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Summary label="Opening" value={loading ? "—" : money(built.opening)} />
        <Summary label={built.inLabel} value={loading ? "—" : money(built.moneyIn)} />
        <Summary label={built.outLabel} value={loading ? "—" : money(built.moneyOut)} />
        <Summary label="Closing" value={loading ? "—" : money(built.closing)} />
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : built.days.length === 0 ? (
          <EmptyState
            title="Nothing in this period"
            description={`${periodLabel(period)}. New entries land here on the day they are kept.`}
            actionLabel="Add an entry"
            onAction={() => openTransactionModal()}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[color:color-mix(in_srgb,var(--ds-gray-1000)_8%,transparent)] text-[11px] uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">
                  <th className="px-5 py-3 font-medium">Time</th>
                  <th className="px-5 py-3 font-medium">Particulars</th>
                  <th className="px-5 py-3 text-right font-medium">{built.inLabel}</th>
                  <th className="px-5 py-3 text-right font-medium">{built.outLabel}</th>
                  <th className="px-5 py-3 text-right font-medium">{built.balanceLabel}</th>
                </tr>
              </thead>
              <tbody>
                {built.days.map((day) => (
                  <Fragment key={day.date}>
                    <tr className="bg-[color-mix(in_srgb,var(--ds-gray-1000)_4%,transparent)]">
                      <td colSpan={4} className="px-5 py-2 text-[12px] font-semibold text-[var(--ds-gray-1000)]">
                        {weekday(day.date)}
                        {", "}
                        {formatDate(day.date)}
                      </td>
                      <td className="px-5 py-2 text-right text-[12px] tabular-nums text-[var(--ds-gray-700)]">
                        Start of day {money(day.opening)}
                      </td>
                    </tr>
                    {day.rows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setSelected(row.tx)}
                        className="cursor-pointer border-b border-[color:color-mix(in_srgb,var(--ds-gray-1000)_6%,transparent)] last:border-b-0 hover:bg-[color-mix(in_srgb,var(--ds-focus-color)_4%,transparent)]"
                      >
                        <td className="px-5 py-3 font-mono text-[12px] tabular-nums text-[var(--ds-gray-700)]">
                          {row.time || "—"}
                        </td>
                        <td className="px-5 py-3">
                          <div className="text-[13px] font-medium text-[var(--ds-gray-1000)]">{row.title}</div>
                          {row.detail ? (
                            <div className="mt-0.5 text-[11px] text-[var(--ds-gray-700)]">{row.detail}</div>
                          ) : null}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-[13px] tabular-nums text-[var(--ds-gray-1000)]">
                          {row.moneyIn ? money(row.moneyIn) : ""}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-[13px] tabular-nums text-[var(--ds-gray-1000)]">
                          {row.moneyOut ? money(row.moneyOut) : ""}
                        </td>
                        <td
                          className={cn(
                            "px-5 py-3 text-right font-mono text-[13px] font-semibold tabular-nums",
                            row.balance < -0.005
                              ? "text-[var(--ds-red-900,var(--ds-gray-1000))]"
                              : "text-[var(--ds-gray-1000)]",
                          )}
                        >
                          {money(row.balance)}
                        </td>
                      </tr>
                    ))}
                    <tr className="border-b border-[color:color-mix(in_srgb,var(--ds-gray-1000)_10%,transparent)]">
                      <td />
                      <td className="px-5 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">
                        Day total
                      </td>
                      <td className="px-5 py-2 text-right font-mono text-[12px] tabular-nums text-[var(--ds-gray-1000)]">
                        {day.moneyIn ? money(day.moneyIn) : ""}
                      </td>
                      <td className="px-5 py-2 text-right font-mono text-[12px] tabular-nums text-[var(--ds-gray-1000)]">
                        {day.moneyOut ? money(day.moneyOut) : ""}
                      </td>
                      <td className="px-5 py-2 text-right font-mono text-[12px] font-semibold tabular-nums text-[var(--ds-gray-1000)]">
                        {money(day.closing)}
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TransactionDetailModal
        transaction={selected}
        baseCurrency={baseCurrency}
        onClose={() => setSelected(null)}
        onEdit={(tx) => {
          setSelected(null);
          openEditTransactionModal(tx);
        }}
      />
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[12px] bg-[var(--ds-background-elevated)] px-3.5 py-3 ds-border">
      <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--ds-gray-700)]">
        {label}
      </div>
      <div className="mt-1 truncate text-[15px] font-semibold tabular-nums text-[var(--ds-gray-1000)]">
        {value}
      </div>
    </div>
  );
}
