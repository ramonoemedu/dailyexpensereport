'use client';

import { getYearOptions } from "@/utils/yearOptions";
import React, { useState, useEffect, useMemo, useRef } from "react";
import dayjs from "dayjs";
import { getBankReportData, hasBankReportCache, onBankReportUpdate, rebuildBankReportData } from "@/services/charts.services";
import { Skeleton, Checkbox } from "@mui/material";
import PrintIcon from '@mui/icons-material/Print';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@/components/NextAdmin/ui/table";
import { cn } from "@/lib/NextAdmin/utils";
import { useParams } from "next/navigation";
import { getBankName } from "@/utils/bankConstants";
import { generateExcel } from "@/utils/excelGenerator";
import { generatePdf } from "@/utils/pdfGenerator";
import { OverviewCard } from "@/components/NextAdmin/Dashboard/overview-cards/card";
import {
  Views as IncomeIcon,
  Profit as ExpenseIcon,
  Product as BalanceIcon
} from "@/components/NextAdmin/Dashboard/overview-cards/icons";
import { DatePicker, LocalizationProvider } from "@mui/x-date-pickers";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";
import { useAuthContext } from "@/components/AuthProvider";

export default function MonthlyReportPage() {
  const params = useParams();
  const bankId = params?.bankId as string;
  const bankName = getBankName(bankId);

  const [allTransactions, setAllTransactions] = useState<any[]>([]);
  const [startingBalance, setStartingBalance] = useState(0);
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(dayjs().month());
  const [year, setYear] = useState(dayjs().year());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [dateFilter, setDateFilter] = useState<string | null>(null);
  const [rebuilding, setRebuilding] = useState(false);

  // --- Import state ---
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importStep, setImportStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [importTxns, setImportTxns] = useState<any[]>([]);
  const [selectedImportIds, setSelectedImportIds] = useState<Set<string>>(new Set());
  const [importError, setImportError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const months = useMemo(() => [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ], []);
  const years = getYearOptions();

  const { currentFamilyId } = useAuthContext();

  useEffect(() => {
    let isMounted = true;
    async function loadReport() {
      if (!hasBankReportCache(currentFamilyId ?? '', bankId, year, month)) setLoading(true);
      try {
        if (!currentFamilyId) return;
        const data = await getBankReportData(currentFamilyId, bankId, year, month);
        if (isMounted) {
          setAllTransactions(data.transactions || []);
          setStartingBalance(data.startingBalance || 0);
        }
      } catch (error) {
        console.error("Report load error:", error);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    if (currentFamilyId) loadReport();

    const unsub = onBankReportUpdate((updatedFamilyId) => {
      if (isMounted && updatedFamilyId === currentFamilyId) loadReport();
    });

    return () => { isMounted = false; unsub(); };
  }, [month, year, bankId, currentFamilyId]);

  // Apply statusFilter client-side (data stored with all statuses)
  const monthlyTransactionsList = useMemo(() => {
    return allTransactions.filter((item: any) => {
      if (statusFilter === 'all') return true;
      return (item.status || 'active') === statusFilter;
    });
  }, [allTransactions, statusFilter]);

  // Derive summary stats from the filtered list — only USD affects the balance
  // (KHR transactions go through the bank but are stored in KHR; the bank statement
  //  shows their USD equivalent, so we must exclude KHR amounts from USD calculations)
  const stats = useMemo(() => {
    let monthlyIncome = 0, monthlyAmount = 0;
    const categoryTotals: Record<string, number> = {};
    monthlyTransactionsList.forEach((item: any) => {
      if (item.isFuture) return;
      if ((item.Currency || 'USD') !== 'USD') return; // skip KHR — bank account is USD
      if (item.Type === 'Income') monthlyIncome += item.Amount;
      else {
        monthlyAmount += item.Amount;
        categoryTotals[item.Category] = (categoryTotals[item.Category] || 0) + item.Amount;
      }
    });
    const sortedCategories = Object.entries(categoryTotals)
      .sort(([, a], [, b]) => (b as number) - (a as number))
      .map(([name, value]) => ({ name, value }));
    return { monthlyIncome, monthlyAmount, startingBalance, sortedCategories, monthlyTransactionsList };
  }, [monthlyTransactionsList, startingBalance]);

  const filteredTransactions = useMemo(() => {
    return monthlyTransactionsList.filter((item: any) => {
      if (dateFilter && item.Date !== dateFilter) return false;
      return true;
    });
  }, [monthlyTransactionsList, dateFilter]);

  const dailyStats = useMemo(() => {
    const result = { debit: 0, credit: 0 };
    filteredTransactions.forEach((item: any) => {
      if ((item.Currency || 'USD') !== 'USD') return;
      if (item.Type === "Income") result.debit += item.Amount;
      else result.credit += item.Amount;
    });
    return result;
  }, [filteredTransactions]);

  const selectedTotal = useMemo(() => {
    return monthlyTransactionsList
      .filter((item: any) => selectedIds.includes(item.id))
      .reduce((acc: number, item: any) => {
        if ((item.Currency || 'USD') !== 'USD') return acc;
        return item.Type === "Income" ? acc + item.Amount : acc - item.Amount;
      }, 0);
  }, [monthlyTransactionsList, selectedIds]);

  const handleExportExcel = async () => {
    const dataToExport = selectedIds.length > 0
      ? monthlyTransactionsList.filter((r: any) => selectedIds.includes(r.id))
      : filteredTransactions;

    await generateExcel("Monthly Financial Report", ["Date", "Description", "Payment Method", "Category", "Type", "Currency", "Debit", "Credit"], dataToExport, bankName);
  };

  const handleExportPdf = () => {
    const dataToExport = selectedIds.length > 0
      ? monthlyTransactionsList.filter((r: any) => selectedIds.includes(r.id))
      : filteredTransactions;

    generatePdf("Monthly Financial Report", ["Date", "Description", "Payment Method", "Category", "Type", "Currency", "Debit", "Credit"], dataToExport, bankName);
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked && stats?.monthlyTransactionsList) {
      setSelectedIds(monthlyTransactionsList.map((item: any) => item.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelectRow = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds([...selectedIds, id]);
    } else {
      setSelectedIds(selectedIds.filter(sid => sid !== id));
    }
  };

  const handleRebuild = async () => {
    if (!currentFamilyId || rebuilding) return;
    setRebuilding(true);
    try {
      const data = await rebuildBankReportData(currentFamilyId, bankId, year, month);
      setAllTransactions(data.transactions || []);
      setStartingBalance(data.startingBalance || 0);
    } catch (error) {
      console.error("Rebuild error:", error);
    } finally {
      setRebuilding(false);
    }
  };

  // --- Import handlers ---
  const handleImportFile = async (file: File) => {
    if (!currentFamilyId) return;
    setImporting(true);
    setImportError('');
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
      const form = new FormData();
      form.append('file', file);
      form.append('bankId', bankId);
      const res = await fetch(`/api/families/${currentFamilyId}/import/bank-statement`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Parse failed');
      setImportTxns(data.transactions || []);
      // Pre-select all non-duplicate transactions
      setSelectedImportIds(new Set(
        (data.transactions || []).filter((t: any) => !t.isDuplicate).map((t: any) => t.id)
      ));
      setImportStep('preview');
    } catch (err: any) {
      setImportError(err.message || 'Failed to parse PDF');
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!currentFamilyId || !selectedImportIds.size) return;
    setImporting(true);
    setImportError('');
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
      const toImport = importTxns.filter(t => selectedImportIds.has(t.id));
      const res = await fetch(`/api/families/${currentFamilyId}/import/bank-statement/confirm`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactions: toImport, bankId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Import failed');
      setImportStep('done');
      // Reload current month data
      const fresh = await rebuildBankReportData(currentFamilyId, bankId, year, month);
      setAllTransactions(fresh.transactions || []);
      setStartingBalance(fresh.startingBalance || 0);
    } catch (err: any) {
      setImportError(err.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  const closeImport = () => {
    setImportOpen(false);
    setImportStep('upload');
    setImportTxns([]);
    setSelectedImportIds(new Set());
    setImportError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  if (loading && allTransactions.length === 0) {
    return (
      <div className="space-y-6 p-6">
        <Skeleton variant="rectangular" height={100} className="rounded-3xl" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[...Array(3)].map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={160} className="rounded-3xl" />
          ))}
        </div>
      </div>
    );
  }

  const netSavings = stats.monthlyIncome - stats.monthlyAmount;
  const currentBankBalance = (stats.startingBalance || 0) + netSavings;

  const formatValue = (val: number, itemCurrency: string = "USD") => {
    const symbol = itemCurrency === "KHR" ? "៛" : "$";
    const digits = itemCurrency === "KHR" ? 0 : 2;
    return `${symbol}${val.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  };

  return (
    <>
    <div className="mx-auto w-full max-w-7xl space-y-8 p-4 md:p-8 print:p-0 animate-fade-in">

      {/* --- Header Section --- */}
      <div className="flex flex-wrap items-end justify-between gap-6 print:hidden">
        <div>
          <h1 className="text-4xl font-black tracking-tight text-dark dark:text-white">
            Statement <span className="text-primary opacity-50">#</span>{months[month].substring(0, 3).toUpperCase()}{year}
          </h1>
          <p className="mt-2 text-base font-medium text-gray-500">
            Comprehensive financial reconciliation for {months[month]}
          </p>
        </div>

        <div className="flex items-center gap-3 bg-white/50 dark:bg-dark-2/50 backdrop-blur-md p-2 rounded-2xl border border-stroke dark:border-dark-3 shadow-sm">
          {!selectedIds.length && (
            <>
              <button
                onClick={handleExportExcel}
                className="flex items-center gap-2 bg-gray-100 dark:bg-dark-3 text-dark dark:text-white px-3 py-2 rounded-xl text-xs font-bold hover:bg-gray-200 transition-all"
              >
                <FileDownloadIcon fontSize="inherit" />
                Excel
              </button>
              <button
                onClick={handleExportPdf}
                className="flex items-center gap-2 bg-gray-100 dark:bg-dark-3 text-dark dark:text-white px-3 py-2 rounded-xl text-xs font-bold hover:bg-gray-200 transition-all"
              >
                <PictureAsPdfIcon fontSize="inherit" />
                PDF
              </button>
              <div className="h-4 w-px bg-gray-300 dark:bg-gray-700" />
            </>
          )}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            className="bg-transparent px-3 py-2 text-sm font-bold outline-none cursor-pointer"
          >
            <option value="all">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <div className="h-4 w-px bg-gray-300 dark:bg-gray-700" />
          <select
            value={month}
            onChange={(e) => setMonth(parseInt(e.target.value))}
            className="bg-transparent px-3 py-2 text-sm font-bold outline-none cursor-pointer"
          >
            {months.map((m, i) => <option key={m} value={i}>{m}</option>)}
          </select>
          <div className="h-4 w-px bg-gray-300 dark:bg-gray-700" />
          <select
            value={year}
            onChange={(e) => setYear(parseInt(e.target.value))}
            className="bg-transparent px-3 py-2 text-sm font-bold outline-none cursor-pointer"
          >
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button
            onClick={() => { setImportOpen(true); setImportStep('upload'); }}
            className="ml-2 flex items-center gap-2 bg-success text-white px-4 py-2 rounded-xl text-sm font-bold hover:opacity-90 transition-all"
          >
            <UploadFileIcon fontSize="small" />
            Import
          </button>
          <button
            onClick={handleRebuild}
            disabled={rebuilding}
            className="ml-2 flex items-center gap-2 bg-warning text-white px-4 py-2 rounded-xl text-sm font-bold hover:opacity-90 transition-all disabled:opacity-50"
          >
            {rebuilding ? "Rebuilding..." : "Rebuild"}
          </button>
          <button
            onClick={() => window.print()}
            className="ml-2 flex items-center gap-2 bg-dark dark:bg-white text-white dark:text-dark px-4 py-2 rounded-xl text-sm font-bold hover:opacity-90 transition-all"
          >
            <PrintIcon fontSize="small" />
            Print
          </button>
        </div>
      </div>

      {/* --- Top Bento Grid Summary --- */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Initial Balance */}
        <div className="group relative overflow-hidden rounded-[32px] bg-gradient-to-br from-blue-600 to-indigo-700 p-8 text-white shadow-xl transition-transform hover:scale-[1.02]">
          <div className="relative z-10">
            <p className="text-xs font-black uppercase tracking-[0.2em] opacity-70">Opening Balance</p>
            <h3 className="mt-3 text-4xl font-black">
              {formatValue(stats.startingBalance || 0)}
            </h3>
            <div className="mt-6 inline-flex items-center rounded-full bg-white/20 px-3 py-1 text-[10px] font-bold">
              AS OF {months[month].toUpperCase()} 1ST
            </div>
          </div>
          <div className="absolute -right-6 -bottom-6 h-32 w-32 rounded-full bg-white/10 blur-3xl group-hover:bg-white/20 transition-all" />
        </div>

        {/* Net Savings */}
        <div className="group relative overflow-hidden rounded-[32px] bg-gradient-to-br from-emerald-500 to-teal-700 p-8 text-white shadow-xl transition-transform hover:scale-[1.02]">
          <div className="relative z-10">
            <p className="text-xs font-black uppercase tracking-[0.2em] opacity-70">Monthly Cash Flow</p>
            <h3 className="mt-3 text-4xl font-black">
              {netSavings >= 0 ? '+' : ''}{formatValue(netSavings)}
            </h3>
            <div className="mt-6 flex items-center gap-3">
              <div className="text-[10px] font-bold bg-black/10 rounded-lg p-2">IN: {formatValue(stats.monthlyIncome)}</div>
              <div className="text-[10px] font-bold bg-black/10 rounded-lg p-2">OUT: {formatValue(stats.monthlyAmount)}</div>
            </div>
          </div>
          <div className="absolute -right-6 -bottom-6 h-32 w-32 rounded-full bg-white/10 blur-3xl" />
        </div>

        {/* Closing Balance */}
        <OverviewCard
          label="Closing Position"
          data={{ value: formatValue(currentBankBalance) }}
          Icon={BalanceIcon}
          gradient="dark"
        />
      </div>

      {dateFilter && (
        <div className="grid gap-4 sm:grid-cols-2 animate-fade-in">
          <OverviewCard
            label={`Total Debit (${dayjs(dateFilter).format('DD MMM')})`}
            data={{ value: formatValue(dailyStats.debit), growthRate: 0 }}
            Icon={IncomeIcon}
            gradient="green"
          />
          <OverviewCard
            label={`Total Credit (${dayjs(dateFilter).format('DD MMM')})`}
            data={{ value: formatValue(dailyStats.credit), growthRate: 0 }}
            Icon={ExpenseIcon}
            gradient="red"
          />
        </div>
      )}

      {/* --- Main Report Section --- */}
      <div className="overflow-hidden rounded-[32px] border border-stroke bg-white/50 backdrop-blur-md shadow-2xl dark:border-white/5 dark:bg-dark-2/50">
        <div className="p-8 border-b border-stroke dark:border-white/5 flex items-center justify-between">
          <h3 className="text-xl font-black">Transaction Ledger</h3>
          <div className="flex items-center gap-4">
            <LocalizationProvider dateAdapter={AdapterDayjs}>
              <DatePicker
                label="Filter by Date"
                value={dateFilter ? dayjs(dateFilter) : null}
                onChange={(d) => setDateFilter(d ? d.format("YYYY-MM-DD") : null)}
                slotProps={{
                  textField: { size: "small", sx: { width: 200 } },
                }}
              />
            </LocalizationProvider>
            {dateFilter && (
              <button
                onClick={() => setDateFilter(null)}
                className="text-xs font-bold text-danger hover:underline"
              >
                Clear Date
              </button>
            )}
            <span className="text-[10px] font-bold bg-primary/10 text-primary px-3 py-1 rounded-full uppercase ml-4">Verified Report</span>
          </div>
        </div>

        <div className="p-2 md:p-6">
          {/* Selection Control Bar */}
          {selectedIds.length > 0 && (
            <div className="mb-6 flex animate-slide-down items-center justify-between rounded-2xl border border-primary/20 bg-white/80 p-4 shadow-sm dark:border-primary/30 dark:bg-dark-2/80 print:hidden">
              <div className="flex items-center gap-6">
                <div className="flex flex-col">
                  <span className="text-[10px] font-black uppercase tracking-widest text-primary/60">Selected Transactions</span>
                  <span className="text-lg font-black text-primary">{selectedIds.length}</span>
                </div>
                <div className="h-10 w-px bg-primary/20" />
                <div className="flex flex-col">
                  <span className="text-[10px] font-black uppercase tracking-widest text-primary/60">Selection Impact</span>
                  <span className={cn(
                    "text-lg font-black",
                    selectedTotal >= 0 ? "text-success" : "text-danger"
                  )}>
                    {selectedTotal >= 0 ? "+" : ""}${Math.abs(selectedTotal).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={handleExportExcel}
                  className="flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-2 text-sm font-bold text-primary transition-all hover:bg-primary/20"
                >
                  <FileDownloadIcon fontSize="small" />
                  Excel
                </button>
                <button
                  onClick={handleExportPdf}
                  className="flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-2 text-sm font-bold text-primary transition-all hover:bg-primary/20"
                >
                  <PictureAsPdfIcon fontSize="small" />
                  PDF
                </button>
                <button
                  onClick={() => setSelectedIds([])}
                  className="ml-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white shadow-lg shadow-primary/25 transition-all hover:bg-opacity-90"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-2xl border border-stroke dark:border-white/5">
            <Table>
              <TableHeader>
                <TableRow className="bg-gray-50/50 dark:bg-white/5">
                  <TableHead className="w-10 px-6">
                    <Checkbox
                      size="small"
                      checked={filteredTransactions.length > 0 && selectedIds.length === filteredTransactions.length}
                      indeterminate={selectedIds.length > 0 && selectedIds.length < filteredTransactions.length}
                      onChange={(e) => handleSelectAll(e.target.checked)}
                    />
                  </TableHead>
                  <TableHead className="font-black text-[10px] uppercase tracking-widest">Date</TableHead>
                  <TableHead className="font-black text-[10px] uppercase tracking-widest">Details</TableHead>
                  <TableHead className="font-black text-[10px] uppercase tracking-widest text-right">Debit (+)</TableHead>
                  <TableHead className="font-black text-[10px] uppercase tracking-widest text-right">Credit (-)</TableHead>
                  <TableHead className="font-black text-[10px] uppercase tracking-widest text-right px-6">Running Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* Initial Row - Only show if not filtering by date or if filtered date is the 1st */}
                {(!dateFilter || dayjs(dateFilter).date() === 1) && (
                  <TableRow className="bg-blue-50/30 dark:bg-blue-500/5 font-bold">
                    <TableCell className="px-6"></TableCell>
                    <TableCell className="px-0 py-4 text-xs opacity-60 italic">01-{month + 1}-{year}</TableCell>
                    <TableCell className="text-xs tracking-tight uppercase">Opening Balance Carried Forward</TableCell>
                    <TableCell className="text-right text-success text-xs">+{formatValue(stats.startingBalance || 0)}</TableCell>
                    <TableCell className="text-right text-xs">-</TableCell>
                    <TableCell className="text-right px-6 font-black text-sm">{formatValue(stats.startingBalance || 0)}</TableCell>
                  </TableRow>
                )}

                {(() => {
                  let runningBalance = stats.startingBalance || 0;
                  return monthlyTransactionsList?.map((item: any, idx: number) => {
                    const isIncome = item.Type === "Income";
                    const isUSD = (item.Currency || 'USD') === 'USD';
                    // Only USD transactions affect the running balance (bank account is USD)
                    if (isUSD) {
                      isIncome ? runningBalance += item.Amount : runningBalance -= item.Amount;
                    }

                    if (dateFilter && item.Date !== dateFilter) return null;

                    const isSelected = selectedIds.includes(item.id);

                    return (
                      <TableRow
                        key={idx}
                        className={cn(
                          "hover:bg-gray-50/50 dark:hover:bg-white/5 transition-colors cursor-pointer",
                          isSelected ? "bg-primary/5 dark:bg-primary/10" : "",
                          item.isFuture && "opacity-40 grayscale italic",
                          !isUSD && "opacity-60"
                        )}
                        onClick={() => handleSelectRow(item.id, !isSelected)}
                      >
                        <TableCell className="px-6" onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            size="small"
                            checked={isSelected}
                            onChange={(e) => handleSelectRow(item.id, e.target.checked)}
                          />
                        </TableCell>
                        <TableCell className="px-0 text-xs text-gray-500">{dayjs(item.Date).format('DD MMM')}</TableCell>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="text-xs font-bold">{item.Description}</span>
                            <span className="text-[9px] uppercase font-black text-gray-400">{item.Category}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-xs font-bold text-emerald-500">{isIncome ? `+${formatValue(item.Amount, item.Currency)}` : ""}</TableCell>
                        <TableCell className="text-right text-xs font-bold text-rose-500">{!isIncome ? `-${formatValue(item.Amount, item.Currency)}` : ""}</TableCell>
                        <TableCell className="text-right px-6 text-xs font-black">
                          {isUSD ? formatValue(runningBalance) : <span className="text-[9px] font-bold text-orange-400 uppercase">KHR only</span>}
                        </TableCell>
                      </TableRow>
                    );
                  });
                })()}
              </TableBody>
            </Table>
          </div>

          {/* --- Footer Verification Section --- */}
          <div className="mt-12 grid grid-cols-1 lg:grid-cols-2 gap-12 px-6 pb-12">
            <div>
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400 mb-6">Expense Breakdown</h4>
              <div className="space-y-5">
                {stats.sortedCategories?.map((cat: any, i: number) => (
                  <div key={i} className="group">
                    <div className="flex justify-between text-[11px] font-bold mb-2">
                      <span className="opacity-70">{cat.name}</span>
                      <span>{formatValue(cat.value)}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-gray-100 dark:bg-white/5 overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all duration-1000"
                        style={{ width: `${(cat.value / stats.monthlyAmount) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[24px] bg-gray-50 dark:bg-white/5 p-8 border border-stroke dark:border-white/5">
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400 mb-6">Final Reconciliation</h4>
              <div className="space-y-4">
                <div className="flex justify-between text-sm">
                  <span className="font-medium opacity-60">Total Income</span>
                  <span className="font-bold text-emerald-500">+{formatValue(stats.monthlyIncome)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="font-medium opacity-60">Total Expenses</span>
                  <span className="font-bold text-rose-500">-{formatValue(stats.monthlyAmount)}</span>
                </div>
                <div className="h-px bg-stroke dark:bg-white/10 my-2" />
                <div className="flex justify-between items-end">
                  <span className="text-xs font-black uppercase">Closing Balance</span>
                  <span className="text-2xl font-black text-primary">{formatValue(currentBankBalance)}</span>
                </div>
              </div>

              <div className="mt-8 p-4 rounded-2xl bg-white dark:bg-dark-2 shadow-sm text-[10px] leading-relaxed font-medium italic opacity-70">
                Notice: This report confirms the starting balance carryover from previous months matches the current verified transaction logs.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    {/* ─── Import Modal ─── */}
    {importOpen && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
        <div className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-[32px] bg-white dark:bg-dark-2 shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-8 py-6 border-b border-stroke dark:border-white/10">
            <div>
              <h2 className="text-xl font-black">Import Bank Statement</h2>
              <p className="text-xs text-gray-500 mt-1">
                {importStep === 'upload' && 'Upload your Chip Mong Bank PDF statement'}
                {importStep === 'preview' && `${importTxns.length} transactions parsed — select which to import`}
                {importStep === 'done' && 'Import complete!'}
              </p>
            </div>
            <button onClick={closeImport} className="text-gray-400 hover:text-gray-700 text-2xl font-bold leading-none">×</button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-8">
            {importError && (
              <div className="mb-4 p-3 rounded-xl bg-danger/10 text-danger text-sm font-bold">{importError}</div>
            )}

            {/* Step 1: Upload */}
            {importStep === 'upload' && (
              <div
                className="flex flex-col items-center justify-center border-2 border-dashed border-stroke dark:border-white/20 rounded-2xl p-16 cursor-pointer hover:border-primary transition-colors"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f?.type === 'application/pdf') handleImportFile(f);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf"
                  className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleImportFile(f); }}
                />
                <UploadFileIcon className="text-primary opacity-50" style={{ fontSize: 64 }} />
                <p className="mt-4 text-lg font-bold text-gray-600 dark:text-gray-300">
                  {importing ? 'Parsing PDF...' : 'Click or drag & drop your PDF statement'}
                </p>
                <p className="mt-1 text-xs text-gray-400">Supports Chip Mong Bank statement format</p>
                {importing && (
                  <div className="mt-4 w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
                )}
              </div>
            )}

            {/* Step 2: Preview */}
            {importStep === 'preview' && (
              <div>
                {/* Summary bar */}
                <div className="flex items-center gap-6 mb-4 p-4 rounded-2xl bg-gray-50 dark:bg-white/5 text-sm">
                  <span className="font-bold">Total: <span className="text-primary">{importTxns.length}</span></span>
                  <span className="font-bold text-success">New: {importTxns.filter(t => !t.isDuplicate).length}</span>
                  <span className="font-bold text-warning">Possible duplicates: {importTxns.filter(t => t.isDuplicate).length}</span>
                  <span className="font-bold">Selected: {selectedImportIds.size}</span>
                  <button
                    className="ml-auto text-xs font-bold text-primary underline"
                    onClick={() => setSelectedImportIds(new Set(importTxns.filter(t => !t.isDuplicate).map((t: any) => t.id)))}
                  >Select new only</button>
                  <button
                    className="text-xs font-bold text-primary underline"
                    onClick={() => setSelectedImportIds(new Set(importTxns.map((t: any) => t.id)))}
                  >Select all</button>
                  <button
                    className="text-xs font-bold text-gray-400 underline"
                    onClick={() => setSelectedImportIds(new Set())}
                  >Deselect all</button>
                </div>

                <div className="overflow-hidden rounded-2xl border border-stroke dark:border-white/5">
                  <table className="w-full text-xs">
                    <thead className="bg-gray-50 dark:bg-white/5">
                      <tr>
                        <th className="px-4 py-3 text-left">
                          <Checkbox size="small"
                            checked={selectedImportIds.size === importTxns.length && importTxns.length > 0}
                            indeterminate={selectedImportIds.size > 0 && selectedImportIds.size < importTxns.length}
                            onChange={e => setSelectedImportIds(e.target.checked ? new Set(importTxns.map((t: any) => t.id)) : new Set())}
                          />
                        </th>
                        <th className="px-3 py-3 text-left font-black uppercase tracking-wider">Date</th>
                        <th className="px-3 py-3 text-left font-black uppercase tracking-wider">Description</th>
                        <th className="px-3 py-3 text-right font-black uppercase tracking-wider">Money In</th>
                        <th className="px-3 py-3 text-right font-black uppercase tracking-wider">Money Out</th>
                        <th className="px-3 py-3 text-right font-black uppercase tracking-wider">Balance</th>
                        <th className="px-3 py-3 text-center font-black uppercase tracking-wider">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importTxns.map(tx => (
                        <tr
                          key={tx.id}
                          className={cn(
                            'border-t border-stroke dark:border-white/5 cursor-pointer hover:bg-gray-50/50 dark:hover:bg-white/5',
                            tx.isDuplicate && 'opacity-50',
                            selectedImportIds.has(tx.id) && 'bg-primary/5'
                          )}
                          onClick={() => {
                            const next = new Set(selectedImportIds);
                            next.has(tx.id) ? next.delete(tx.id) : next.add(tx.id);
                            setSelectedImportIds(next);
                          }}
                        >
                          <td className="px-4 py-2" onClick={e => e.stopPropagation()}>
                            <Checkbox size="small"
                              checked={selectedImportIds.has(tx.id)}
                              onChange={e => {
                                const next = new Set(selectedImportIds);
                                e.target.checked ? next.add(tx.id) : next.delete(tx.id);
                                setSelectedImportIds(next);
                              }}
                            />
                          </td>
                          <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{dayjs(tx.date).format('DD MMM YYYY')}</td>
                          <td className="px-3 py-2 max-w-[280px] truncate" title={tx.description}>{tx.description}</td>
                          <td className="px-3 py-2 text-right font-bold text-emerald-500">{tx.moneyIn > 0 ? `+$${tx.moneyIn.toFixed(2)}` : ''}</td>
                          <td className="px-3 py-2 text-right font-bold text-rose-500">{tx.moneyOut > 0 ? `-$${tx.moneyOut.toFixed(2)}` : ''}</td>
                          <td className="px-3 py-2 text-right font-black">${tx.balance.toFixed(2)}</td>
                          <td className="px-3 py-2 text-center">
                            {tx.isDuplicate
                              ? <span className="px-2 py-0.5 rounded-full bg-warning/10 text-warning text-[10px] font-bold">Duplicate</span>
                              : <span className="px-2 py-0.5 rounded-full bg-success/10 text-success text-[10px] font-bold">New</span>
                            }
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Step 3: Done */}
            {importStep === 'done' && (
              <div className="flex flex-col items-center justify-center py-16 gap-4">
                <div className="text-6xl">✅</div>
                <h3 className="text-xl font-black text-success">Import Successful!</h3>
                <p className="text-gray-500 text-sm">{selectedImportIds.size} transactions imported and report rebuilt.</p>
              </div>
            )}
          </div>

          {/* Footer */}
          {importStep !== 'done' && (
            <div className="px-8 py-4 border-t border-stroke dark:border-white/10 flex justify-end gap-3">
              <button onClick={closeImport} className="px-5 py-2 rounded-xl bg-gray-100 dark:bg-dark-3 text-sm font-bold hover:opacity-80">
                Cancel
              </button>
              {importStep === 'preview' && (
                <button
                  onClick={handleConfirmImport}
                  disabled={importing || selectedImportIds.size === 0}
                  className="px-6 py-2 rounded-xl bg-primary text-white text-sm font-bold hover:opacity-90 disabled:opacity-50"
                >
                  {importing ? 'Importing...' : `Import ${selectedImportIds.size} Transactions`}
                </button>
              )}
            </div>
          )}
          {importStep === 'done' && (
            <div className="px-8 py-4 border-t border-stroke dark:border-white/10 flex justify-end">
              <button onClick={closeImport} className="px-6 py-2 rounded-xl bg-primary text-white text-sm font-bold hover:opacity-90">
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    )}
    </>
  );
}