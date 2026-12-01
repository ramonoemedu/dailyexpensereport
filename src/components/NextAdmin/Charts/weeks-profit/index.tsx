"use client";

import { getYearOptions } from "@/utils/yearOptions";
import { cn } from "@/lib/NextAdmin/utils";
import { getWeeksProfitData } from "@/services/charts.services";
import { WeeksProfitChart } from "./chart";
import { useEffect, useState } from "react";
import { Skeleton } from "@mui/material";
import { useAuthContext } from "@/components/AuthProvider";

type PropsType = {
  month?: number;
  year?: number;
  className?: string;
  preloadedData?: { sales: any[]; revenue: any[] };
};

export function WeeksProfit({ className, month: propMonth, year: propYear, preloadedData }: PropsType) {
  const [internalMonth, setInternalMonth] = useState(propMonth ?? new Date().getMonth());
  const [internalYear, setInternalYear] = useState(propYear ?? new Date().getFullYear());

  const month = propMonth !== undefined ? propMonth : internalMonth;
  const year = propYear !== undefined ? propYear : internalYear;

  const [data, setData] = useState<any>(preloadedData || null);
  const [loading, setLoading] = useState(!preloadedData);
  const { currentFamilyId } = useAuthContext();

  // Sync when parent passes updated preloaded data (matches current month/year)
  useEffect(() => {
    if (preloadedData && propMonth === internalMonth && propYear === internalYear) {
      setData(preloadedData);
      setLoading(false);
    }
  }, [preloadedData, propMonth, propYear, internalMonth, internalYear]);

  useEffect(() => {
    // Skip fetching if we have preloaded data and the month/year hasn't changed from parent
    const usingParentData = preloadedData && month === propMonth && year === propYear;
    if (usingParentData) return;

    async function loadData() {
      setLoading(true);
      try {
        if (!currentFamilyId) { setData({ sales: [], revenue: [] }); return; }
        const result = await getWeeksProfitData(month, year, currentFamilyId);
        setData(result);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [month, year, currentFamilyId, preloadedData, propMonth, propYear]);

  if (loading || !data) {
    return (
      <div className={cn("rounded-[10px] bg-white p-7.5 shadow-1 dark:bg-dark-2", className)}>
        <Skeleton variant="text" width="40%" height={32} className="mb-4" />
        <Skeleton variant="rectangular" height={370} className="rounded-xl" />
      </div>
    );
  }

  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const years = getYearOptions();

  return (
    <div
      className={cn(
        "rounded-[10px] bg-white px-7.5 pt-7.5 shadow-1 dark:bg-dark-2 dark:shadow-card",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <h2 className="text-body-2xlg font-bold text-dark dark:text-white">
          Top Expense Categories
        </h2>

        <div className="flex items-center gap-2">
          <select
            value={month}
            onChange={(e) => setInternalMonth(parseInt(e.target.value))}
            className="rounded-lg border border-stroke bg-transparent px-3 py-1.5 text-xs font-medium outline-none focus:border-primary dark:border-dark-3 dark:bg-dark-2"
          >
            {months.map((m, i) => <option key={m} value={i}>{m}</option>)}
          </select>
          <select
            value={year}
            onChange={(e) => setInternalYear(parseInt(e.target.value))}
            className="rounded-lg border border-stroke bg-transparent px-3 py-1.5 text-xs font-medium outline-none focus:border-primary dark:border-dark-3 dark:bg-dark-2"
          >
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      <WeeksProfitChart data={data} />
    </div>
  );
}