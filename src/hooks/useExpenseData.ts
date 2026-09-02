'use client';

import React, { useState, useEffect, useCallback, useMemo } from "react";
import { useAuthContext } from "@/components/AuthProvider";
import dayjs from "dayjs";

import { PAGE_SIZE } from "@/utils/KeySanitizer";
import { sendTelegramNotification, formatExpenseMessage } from "@/utils/telegramService";
import { invalidateFamilyCache } from "@/services/charts.services";
import { cacheRead, cacheWrite, cacheInvalidate } from "@/utils/clientCache";

// Dropdown/settings cache TTL (stored in the shared clientCache so that
// cacheInvalidate('expense-types:<familyId>') from the settings page also busts it)
type SettingsCacheEntry = {
  incomeCategories: string[];
  expenseCategories: string[];
};
const SETTINGS_CACHE_TTL_MS = 30 * 60_000;

export function useExpenseData(options?: {
  paymentMethodFilter?: string | string[],
  balanceType?: 'bank' | 'cash',
  bankId?: string,
  statusFilter?: 'all' | 'active' | 'inactive',
  familyId?: string,
  useServerPagination?: boolean,
}) {
  const { currentFamilyId, loading: authLoading } = useAuthContext();
  const useServerPagination = options?.useServerPagination === true;
  const familyId = options?.familyId || currentFamilyId;
  const [allRows, setAllRows] = useState<Record<string, any>[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [balanceRecords, setBalanceRecords] = useState<{year: number, month: number, amount: number, amountKHR?: number}[]>([]);
  const [filters, setFilters] = useState({
    searchText: "",
    date: null as string | null,
    typeFilter: "All",
    month: new Date().getMonth(),
    year: new Date().getFullYear(),
    statusFilter: "active"
  });
  const [serverRows, setServerRows] = useState<Record<string, any>[]>([]);
  const [serverTotalRows, setServerTotalRows] = useState(0);
  const [serverUniqueDescriptions, setServerUniqueDescriptions] = useState<string[]>([]);
  const [serverStats, setServerStats] = useState<any>({
    weeklyIncome: 0,
    weeklyExpense: 0,
    monthlyIncome: 0,
    monthlyExpense: 0,
    totalIncome: 0,
    totalExpense: 0,
    startingBalance: 0,
    currentBalance: 0,
    startingBalanceKHR: 0,
    monthlyIncomeKHR: 0,
    monthlyExpenseKHR: 0,
    currentBalanceKHR: 0,
  });
  const [serverFilteredStats, setServerFilteredStats] = useState<any>({
    totalDebit: 0,
    totalCredit: 0,
    totalDebitKHR: 0,
    totalCreditKHR: 0,
  });
  const paymentMethodsParam = Array.isArray(options?.paymentMethodFilter)
    ? [...options.paymentMethodFilter].join("|")
    : options?.paymentMethodFilter || "";
  const balanceTypeParam = options?.balanceType || "bank";
  const bankIdParam = options?.bankId || "";
  const optionStatusParam = options?.statusFilter || "active";

  const getAuthHeaders = useCallback(async () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
    if (!token) throw new Error("Authentication token is missing.");
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
  }, []);

  const fetchAllData = useCallback(async (_forceRefresh = false) => {
    if (authLoading) {
      setLoading(true);
      return;
    }

    setLoading(true);
    try {
      if (!familyId) {
        setAllRows([]);
        setBalanceRecords([]);
        return;
      }

      const headers = await getAuthHeaders();

      // Fetch all expenses (no month filter) for client-side filtering
      const expRes = await fetch(`/api/families/${familyId}/expenses?all=true`, {
        method: "GET",
        headers,
        cache: 'no-store',
      });
      const expPayload = await expRes.json();
      if (!expRes.ok) throw new Error(expPayload?.error || "Failed to fetch expenses.");
      const data: Record<string, any>[] = Array.isArray(expPayload?.rows) ? expPayload.rows : [];
      setAllRows(data);

      // Fetch balances from the appropriate API
      const balanceEndpoint = options?.balanceType === 'cash'
        ? `/api/families/${familyId}/cash-balances`
        : `/api/families/${familyId}/balances`;
      const balRes = await fetch(balanceEndpoint, { headers });
      const balPayload = balRes.ok ? await balRes.json() : { balances: [] };
      const balancesList: any[] = balPayload.balances || [];

      // Filter by bankId for bank balances
      const filteredBalances = (options?.balanceType !== 'cash' && options?.bankId)
        ? balancesList.filter((b: any) => b.bankId === options.bankId)
        : balancesList;

      const balances = filteredBalances
        .map((b: any) => ({
          year: Number(b.year),
          month: Number(b.month),
          amount: Number(b.amount || 0),
          amountKHR: Number(b.amountKHR || 0),
        }))
        .filter((b) => Number.isFinite(b.year) && Number.isFinite(b.month))
        .sort((a, b) => (a.year * 12 + a.month) - (b.year * 12 + b.month));

      setBalanceRecords(balances);

    } catch (err) {
      console.error("Error fetching data:", err);
    } finally {
      setLoading(false);
    }
  }, [authLoading, familyId, options?.balanceType, options?.bankId, getAuthHeaders]);

  const filteredRows = useMemo(() => {
    return allRows.filter((row) => {
      const effectiveStatusFilter = options?.statusFilter || filters.statusFilter;
      if (effectiveStatusFilter && effectiveStatusFilter !== 'all') {
        if (effectiveStatusFilter === 'active' && row.status === 'inactive') return false;
        if (effectiveStatusFilter === 'inactive' && row.status !== 'inactive') return false;
      }

      if (options?.paymentMethodFilter) {
        const method = row["Payment Method"] || row["Payment_Method"];
        const normalizedMethod = (method || "").toString().toLowerCase().trim();
        const filterArray = Array.isArray(options.paymentMethodFilter)
          ? options.paymentMethodFilter
          : [options.paymentMethodFilter];

        const expandedFilters = filterArray.flatMap(f => {
          const lowerF = f.toLowerCase();
          if (lowerF.includes("chip mong")) return [lowerF, "from chipmong bank to acaleda", "chip mong bank"];
          if (lowerF.includes("acleda")) return [lowerF, "acleda bank", "from chipmong bank to acaleda"];
          return [lowerF];
        });

        if (!expandedFilters.some(f => normalizedMethod.includes(f) || f.includes(normalizedMethod))) return false;
      }

      if (filters.searchText) {
        const search = filters.searchText.toLowerCase();
        const searchFields = ["Description", "Payment Method", "Category"];
        const matchesSearch = searchFields.some((field) => {
          const val = row[field];
          return val && val.toString().toLowerCase().includes(search);
        });
        if (!matchesSearch) return false;
      }

      if (filters.date && row["Date"] !== filters.date) {
        return false;
      }

      if (filters.typeFilter !== "All" && row["Type"] !== filters.typeFilter) {
        return false;
      }

      const rowDate = dayjs(row["Date"]);
      if (rowDate.month() !== filters.month || rowDate.year() !== filters.year) {
        if (!filters.date) return false;
      }

      return true;
    });
  }, [allRows, filters, options?.paymentMethodFilter, options?.statusFilter]);

  const [page, setPage] = useState(1);

  const uniqueDescriptions = useMemo(() => {
    const descriptions = allRows.map(row => row.Description).filter(Boolean);
    return Array.from(new Set(descriptions)).sort();
  }, [allRows]);

  const stats = useMemo(() => {
    const filterMonth = filters.month;
    const filterYear = filters.year;
    const effectiveStatusFilter = options?.statusFilter || filters.statusFilter;

    const result = {
      weeklyIncome: 0,
      weeklyExpense: 0,
      monthlyIncome: 0,
      monthlyExpense: 0,
      totalIncome: 0,
      totalExpense: 0,
      startingBalance: 0,
      currentBalance: 0,
      startingBalanceKHR: 0,
      monthlyIncomeKHR: 0,
      monthlyExpenseKHR: 0,
      currentBalanceKHR: 0,
    };

    const targetTime = filterYear * 12 + filterMonth;
    const anchor = [...balanceRecords].reverse().find(r => (r.year * 12 + r.month) <= targetTime);

    let baseBalance = 0;
    let baseBalanceKHR = 0;
    let anchorYear = 0;
    let anchorMonth = 0;
    let hasAnchor = false;

    if (anchor) {
      baseBalance = (anchor as any).amount || 0;
      baseBalanceKHR = (anchor as any).amountKHR || 0;
      anchorYear = anchor.year;
      anchorMonth = anchor.month;
      hasAnchor = true;
    }

    allRows.forEach(row => {
      const status = row.status || 'active';

      if (effectiveStatusFilter && effectiveStatusFilter !== 'all') {
        if (effectiveStatusFilter === 'active' && status === 'inactive') return;
        if (effectiveStatusFilter === 'inactive' && status !== 'inactive') return;
      }

      if (options?.paymentMethodFilter) {
        const method = row["Payment Method"] || row["Payment_Method"];
        const normalizedMethod = (method || "").toString().toLowerCase().trim();
        const filterArray = Array.isArray(options.paymentMethodFilter)
          ? options.paymentMethodFilter
          : [options.paymentMethodFilter];

        const expandedFilters = filterArray.flatMap(f => {
          const lowerF = f.toLowerCase();
          if (lowerF.includes("chip mong")) return [lowerF, "from chipmong bank to acaleda", "chip mong bank"];
          if (lowerF.includes("acleda")) return [lowerF, "acleda bank", "from chipmong bank to acaleda"];
          return [lowerF];
        });

        if (!expandedFilters.some(f => normalizedMethod.includes(f) || f.includes(normalizedMethod))) return;
      }

      const date = dayjs(row.Date);
      const isFuture = date.isAfter(dayjs(), 'day');

      const amount = Math.abs(parseFloat(row["Amount (Income/Expense)"] || row["Amount"] || 0));
      const currency = row["Currency"] || "USD";
      const isIncome = row.Type === 'Income';

      if (hasAnchor) {
        const transTime = date.year() * 12 + date.month();
        const anchorTime = anchorYear * 12 + anchorMonth;
        if (transTime >= anchorTime && transTime < targetTime) {
          if (currency === "KHR") {
            if (isIncome) baseBalanceKHR += amount;
            else baseBalanceKHR -= amount;
          } else {
            if (isIncome) baseBalance += amount;
            else baseBalance -= amount;
          }
        }
      }

      if (isFuture) return;

      const isTargetMonth = date.month() === filterMonth && date.year() === filterYear;
      const isTargetWeek = date.isSame(dayjs(), 'week');

      if (currency === "KHR") {
        if (isIncome) {
          if (isTargetMonth) result.monthlyIncomeKHR += amount;
        } else {
          if (isTargetMonth) result.monthlyExpenseKHR += amount;
        }
      } else {
        if (isIncome) {
          result.totalIncome += amount;
          if (isTargetWeek) result.weeklyIncome += amount;
          if (isTargetMonth) result.monthlyIncome += amount;
        } else {
          result.totalExpense += amount;
          if (isTargetWeek) result.weeklyExpense += amount;
          if (isTargetMonth) result.monthlyExpense += amount;
        }
      }
    });

    result.startingBalance = baseBalance;
    result.currentBalance = baseBalance + result.monthlyIncome - result.monthlyExpense;

    result.startingBalanceKHR = baseBalanceKHR;
    result.currentBalanceKHR = baseBalanceKHR + result.monthlyIncomeKHR - result.monthlyExpenseKHR;

    return result;
  }, [allRows, filters.month, filters.year, filters.statusFilter, balanceRecords, options?.paymentMethodFilter, options?.statusFilter]);

  const filteredStats = useMemo(() => {
    const result = {
      totalDebit: 0,
      totalCredit: 0,
      totalDebitKHR: 0,
      totalCreditKHR: 0
    };

    filteredRows.forEach(row => {
      const amount = Math.abs(parseFloat(row["Amount (Income/Expense)"] || row["Amount"] || 0));
      const isIncome = row.Type === 'Income';
      const currency = row["Currency"] || "USD";

      if (currency === "KHR") {
        if (isIncome) result.totalDebitKHR += amount;
        else result.totalCreditKHR += amount;
      } else {
        if (isIncome) result.totalDebit += amount;
        else result.totalCredit += amount;
      }
    });

    return result;
  }, [filteredRows]);

  const paginatedRows = useMemo(() => {
    if (useServerPagination) return serverRows;
    const start = (page - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, page, serverRows, useServerPagination]);

  const filtersRef = React.useRef(filters);
  filtersRef.current = filters;

  const fetchRows = useCallback(
    async (pageNumber: number, newFilters?: typeof filters) => {
      const effectiveFilters = newFilters || filtersRef.current;
      if (newFilters) {
        setFilters((prev) => {
          const isSame =
            prev.searchText === newFilters.searchText &&
            prev.date === newFilters.date &&
            prev.typeFilter === newFilters.typeFilter &&
            prev.month === newFilters.month &&
            prev.year === newFilters.year &&
            prev.statusFilter === newFilters.statusFilter;
          return isSame ? prev : newFilters;
        });
      }
      setPage(pageNumber);

      if (!useServerPagination) return;
      if (authLoading || !familyId) return;

      const headers = await getAuthHeaders();
      const params = new URLSearchParams({
        page: String(pageNumber),
        pageSize: String(PAGE_SIZE),
        month: String(effectiveFilters.month),
        year: String(effectiveFilters.year),
        date: effectiveFilters.date || "",
        searchText: effectiveFilters.searchText || "",
        typeFilter: effectiveFilters.typeFilter || "All",
        statusFilter: (effectiveFilters.statusFilter || optionStatusParam) as string,
        paymentMethods: paymentMethodsParam,
        balanceType: balanceTypeParam,
        bankId: bankIdParam,
      });

      const cacheKey = `expenses:${familyId}:${params.toString()}`;
      const TTL = 30_000;
      const cached = cacheRead<any>(cacheKey, TTL);

      const applyPayload = (payload: any) => {
        setServerRows(Array.isArray(payload?.rows) ? payload.rows : []);
        setServerTotalRows(Number(payload?.totalRows || 0));
        setServerStats((prev: any) => payload?.stats || prev);
        setServerFilteredStats((prev: any) => payload?.filteredStats || prev);
        setServerUniqueDescriptions(Array.isArray(payload?.uniqueDescriptions) ? payload.uniqueDescriptions : []);
      };

      if (cached) {
        applyPayload(cached);
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const res = await fetch(`/api/families/${familyId}/expenses?${params.toString()}`, { method: "GET", headers, cache: 'no-store' });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error || "Failed to fetch expenses.");
        cacheWrite(cacheKey, payload);
        applyPayload(payload);
      } catch (err) {
        console.error("Error fetching paginated rows:", err);
      } finally {
        setLoading(false);
      }
    },
    [
      authLoading,
      familyId,
      getAuthHeaders,
      balanceTypeParam,
      bankIdParam,
      optionStatusParam,
      paymentMethodsParam,
      useServerPagination,
    ]
  );

  const [dropdownOptions, setDropdownOptions] = useState<Record<string, string[]>>({
    "Payment Method": ["Cash", "ABA Bank", "ACLEDA Bank", "Chip Mong Bank", "From Chipmong bank to ACALEDA", "CIMB Bank"],
    "Type": ["Expense", "Income"],
    "Currency": ["USD", "KHR"],
    "Category": [],
    "incomeCategories": [],
    "expenseCategories": []
  });

  useEffect(() => {
    if (authLoading || !currentFamilyId) return;

    const settingsCacheKey = `settings-types:${currentFamilyId}`;
    const cached = cacheRead<SettingsCacheEntry>(settingsCacheKey, SETTINGS_CACHE_TTL_MS);
    if (cached) {
      setDropdownOptions(prev => ({
        ...prev,
        "incomeCategories": cached.incomeCategories,
        "expenseCategories": cached.expenseCategories,
        "Category": [...new Set([...cached.incomeCategories, ...cached.expenseCategories])]
      }));
      return;
    }

    async function fetchSettings() {
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
        if (!token) return;
        const res = await fetch(`/api/families/${currentFamilyId}/settings/types`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) return;
        const { expenseTypes, incomeTypes } = await res.json();

        const toStringList = (value: any): string[] => {
          if (Array.isArray(value)) {
            return value
              .map((item) => {
                if (typeof item === 'string') return item;
                if (item && typeof item === 'object') return item.name || item.label || item.value || null;
                return null;
              })
              .filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
          }
          if (value && typeof value === 'object') return Object.keys(value).filter((key) => key.trim().length > 0);
          return [];
        };

        const incomeCategories = toStringList(incomeTypes);
        const expenseCategories = toStringList(expenseTypes);

        cacheWrite(settingsCacheKey, { incomeCategories, expenseCategories });
        setDropdownOptions(prev => ({
          ...prev,
          "incomeCategories": incomeCategories,
          "expenseCategories": expenseCategories,
          "Category": [...new Set([...incomeCategories, ...expenseCategories])]
        }));
      } catch (err) {
        console.error("Error fetching category settings:", err);
      }
    }
    fetchSettings();
  }, [authLoading, currentFamilyId]);

  const saveEntry = async (id: string | null, data: Record<string, any>, sendNotification: boolean = true) => {
    setSaving(true);
    try {
      if (!familyId) throw new Error("No familyId set");
      const headers = await getAuthHeaders();
      if (id) {
        const res = await fetch(`/api/families/${familyId}/expenses/${id}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify({ data }),
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error || "Failed to update expense.");
      } else {
        const res = await fetch(`/api/families/${familyId}/expenses`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            data: {
              ...data,
              status: 'active',
              createdAt: new Date().toISOString()
            }
          }),
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error || "Failed to create expense.");
      }

      invalidateFamilyCache(familyId);

      if (sendNotification) {
        const message = formatExpenseMessage(id ? 'Updated' : 'Created', data, stats);
        await sendTelegramNotification(message);
      }

      if (useServerPagination) {
        await fetchRows(page, filters);
      } else {
        await fetchAllData(true);
      }
      return true;
    } catch (err: any) {
      console.error("Error saving entry:", err);
      if (sendNotification) {
        const errorMessage = formatExpenseMessage('Error', data, stats, err.message);
        await sendTelegramNotification(errorMessage, true);
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  const deactivateEntry = async (id: string, sendNotification: boolean = true) => {
    try {
      if (!familyId) throw new Error("No familyId set");
      // Find record from local state for notification
      const recordData = allRows.find(r => r.id === id) || null;

      const headers = await getAuthHeaders();
      const res = await fetch(`/api/families/${familyId}/expenses/${id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ data: { status: 'inactive' } }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error || "Failed to deactivate expense.");

      invalidateFamilyCache(familyId);

      if (sendNotification && recordData) {
        const message = formatExpenseMessage('Deactivated', recordData, stats);
        await sendTelegramNotification(message);
      }

      if (useServerPagination) {
        await fetchRows(page, filters);
      } else {
        await fetchAllData(true);
      }
      return true;
    } catch (err) {
      console.error("Error deactivating entry:", err);
      return false;
    }
  };

  const activateEntry = async (id: string, sendNotification: boolean = true) => {
    try {
      if (!familyId) throw new Error("No familyId set");
      // Find record from local state for notification
      const recordData = allRows.find(r => r.id === id) || null;

      const headers = await getAuthHeaders();
      const res = await fetch(`/api/families/${familyId}/expenses/${id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ data: { status: 'active' } }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error || "Failed to activate expense.");

      invalidateFamilyCache(familyId);

      if (sendNotification && recordData) {
        const message = formatExpenseMessage('Activated', recordData, stats);
        await sendTelegramNotification(message);
      }

      if (useServerPagination) {
        await fetchRows(page, filters);
      } else {
        await fetchAllData(true);
      }
      return true;
    } catch (err) {
      console.error("Error activating entry:", err);
      return false;
    }
  };

  useEffect(() => {
    if (useServerPagination) return;
    fetchAllData();
  }, [fetchAllData, useServerPagination]);

  return {
    rows: paginatedRows,
    loading,
    saving,
    totalRows: useServerPagination ? serverTotalRows : filteredRows.length,
    fetchRows,
    dropdownOptions,
    saveEntry,
    deactivateEntry,
    activateEntry,
    refreshCount: fetchAllData,
    stats: useServerPagination ? serverStats : stats,
    filteredStats: useServerPagination ? serverFilteredStats : filteredStats,
    uniqueDescriptions: useServerPagination ? serverUniqueDescriptions : uniqueDescriptions,
  };
}
