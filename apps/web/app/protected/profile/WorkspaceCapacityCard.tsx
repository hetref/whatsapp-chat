"use client";

import Link from "next/link";
import { CreditCard, Users, HardDrive, ArrowRight } from "lucide-react";

interface WorkspaceCapacityCardProps {
  planTier: string | null;
  contactsUsed: number;
  contactsLimit: number;
  storageUsedFormatted?: string;
  storageLimitFormatted?: string;
  storageUsed: number;
  storageLimit: number;
}

export function WorkspaceCapacityCard({
  planTier,
  contactsUsed,
  contactsLimit,
  storageUsedFormatted,
  storageLimitFormatted,
  storageUsed,
  storageLimit,
}: WorkspaceCapacityCardProps) {
  const contactsPct = Math.min(100, Math.round((contactsUsed / contactsLimit) * 100));
  const storagePct = Math.min(100, Math.round((storageUsed / storageLimit) * 100));

  return (
    <div className="lg:col-span-5 rounded-2xl border border-stone-200/80 dark:border-stone-800/80 bg-white/80 dark:bg-stone-900/70 backdrop-blur-md shadow-[0_4px_20px_-4px_rgba(30,45,35,0.06)] p-1.5 flex flex-col justify-between">
      <div className="h-full rounded-[calc(1rem-0.125rem)] bg-[#FAF8F5]/80 dark:bg-stone-900/90 p-5 sm:p-6 border border-stone-200/60 dark:border-stone-800/60 flex flex-col justify-center space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-stone-200/60 dark:border-stone-800/60">
          <div className="flex items-center gap-2.5">
            <div className="size-8 rounded-lg bg-[#5F7C65]/12 border border-[#5F7C65]/20 flex items-center justify-center text-[#5F7C65]">
              <CreditCard className="size-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                Workspace Capacity
              </h3>
              <p className="text-[11px] text-stone-500 dark:text-stone-400">
                Active Plan &amp; Storage Quotas
              </p>
            </div>
          </div>
          <Link
            href="/protected/billing"
            className="text-xs font-semibold text-[#2D583F] dark:text-[#8EAE95] hover:underline flex items-center gap-1"
          >
            Manage
            <ArrowRight className="size-3" />
          </Link>
        </div>

        {/* Contacts */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-stone-600 dark:text-stone-400 flex items-center gap-1.5">
              <Users className="size-3.5 text-stone-400" />
              Active Contacts
            </span>
            <span className="font-mono text-stone-800 dark:text-stone-200 font-semibold">
              {contactsUsed.toLocaleString()} / {contactsLimit.toLocaleString()}
            </span>
          </div>
          <div className="h-2 w-full bg-stone-200/80 dark:bg-stone-700/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#5F7C65] rounded-full transition-all duration-500"
              style={{ width: `${contactsPct}%` }}
            />
          </div>
        </div>

        {/* Storage */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-stone-600 dark:text-stone-400 flex items-center gap-1.5">
              <HardDrive className="size-3.5 text-stone-400" />
              Media Storage
            </span>
            <span className="font-mono text-stone-800 dark:text-stone-200 font-semibold">
              {storageUsedFormatted || "0 B"} / {storageLimitFormatted || "500 MB"}
            </span>
          </div>
          <div className="h-2 w-full bg-stone-200/80 dark:bg-stone-700/80 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#5F7C65] rounded-full transition-all duration-500"
              style={{ width: `${storagePct}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
