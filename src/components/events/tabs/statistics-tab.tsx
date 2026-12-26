"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, BarChart3, ShieldCheck, Users } from "lucide-react";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { formatDisplayDateTime } from "@/lib/format";
import type { AdminStatsData } from "./types";

interface StatisticsTabProps {
  stats: AdminStatsData;
}

export function StatisticsTab({ stats }: StatisticsTabProps) {
  const [auditFilter, setAuditFilter] = useState("all");
  const { funnel, demographics, sessionsSummary, staffAccountability } = stats;

  const auditActions = Array.from(
    new Set(stats.auditLogs.map((l) => l.action))
  ).sort();
  const filteredLogs =
    auditFilter === "all"
      ? stats.auditLogs
      : stats.auditLogs.filter((l) => l.action === auditFilter);

  return (
    <div className="space-y-6">
      {/* Funnel KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Registered
          </p>
          <p className="mt-1 font-heading text-xl font-bold text-[#002855]">
            {funnel.totalRegistered}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Pending Review
          </p>
          <p className="mt-1 font-heading text-xl font-bold text-amber-700">
            {funnel.pendingCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Approved ({funnel.approvalRate}%)
          </p>
          <p className="mt-1 font-heading text-xl font-bold text-[#00629b]">
            {funnel.approvedCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Rejected (Audit)
          </p>
          <p className="mt-1 font-heading text-xl font-bold text-[#ba0c2f]">
            {funnel.rejectedCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Checked In ({funnel.showUpRate}%)
          </p>
          <p className="mt-1 font-heading text-xl font-bold text-[#1e6b0a]">
            {funnel.checkedInCount}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-3.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Catering (Att / Org)
          </p>
          <p className="mt-1 font-heading text-xl font-bold text-[#772583]">
            {funnel.attendeeCateringCount} / {funnel.organizerCateringCount}
          </p>
        </div>
      </div>

      {/* Registration Timeline Chart */}
      <div className="rounded-xl border border-border bg-white p-5">
        <div className="mb-4 flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[#772583]" aria-hidden="true" />
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Registrations Over Time (Cairo Date)
          </h3>
        </div>
        {stats.registrationsByDay.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            No registrations recorded yet.
          </p>
        ) : (
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.registrationsByDay}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar
                  dataKey="count"
                  name="Registrations"
                  fill="#772583"
                  maxBarSize={56}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Demographics Breakdown */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-xl border border-border bg-white p-4">
          <h3 className="mb-3 flex items-center gap-1.5 font-heading text-sm font-bold text-[#002855]">
            <Users className="h-4 w-4 text-[#772583]" aria-hidden="true" />
            Gender &amp; Top Universities
          </h3>
          <div className="mb-3 flex gap-2 text-xs">
            <span className="rounded-md bg-[#ebf3f8] px-2.5 py-1 font-semibold text-[#00629b]">
              Male: {demographics.gender.male}
            </span>
            <span className="rounded-md bg-[#f5edf7] px-2.5 py-1 font-semibold text-[#5a1b63]">
              Female: {demographics.gender.female}
            </span>
          </div>
          <ul className="space-y-1.5 text-xs">
            {demographics.topUniversities.map((u) => (
              <li key={u.name} className="flex justify-between gap-2">
                <span className="truncate text-foreground">{u.name}</span>
                <span className="shrink-0 font-bold text-[#002855]">{u.count}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-border bg-white p-4">
          <h3 className="mb-3 font-heading text-sm font-bold text-[#002855]">
            Top Faculties
          </h3>
          <ul className="space-y-1.5 text-xs">
            {demographics.topFaculties.length === 0 ? (
              <li className="text-muted-foreground">No data yet.</li>
            ) : (
              demographics.topFaculties.map((f) => (
                <li key={f.name} className="flex justify-between gap-2">
                  <span className="truncate text-foreground">{f.name}</span>
                  <span className="shrink-0 font-bold text-[#002855]">{f.count}</span>
                </li>
              ))
            )}
          </ul>
        </div>

        <div className="rounded-xl border border-border bg-white p-4">
          <h3 className="mb-3 font-heading text-sm font-bold text-[#002855]">
            Top Majors
          </h3>
          <ul className="space-y-1.5 text-xs">
            {demographics.topMajors.length === 0 ? (
              <li className="text-muted-foreground">No data yet.</li>
            ) : (
              demographics.topMajors.map((m) => (
                <li key={m.name} className="flex justify-between gap-2">
                  <span className="truncate text-foreground">{m.name}</span>
                  <span className="shrink-0 font-bold text-[#002855]">{m.count}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>

      {/* Session Occupancy & Show-Up Table */}
      {sessionsSummary.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <div className="border-b border-border px-4 py-3">
            <h3 className="font-heading text-sm font-bold text-[#002855]">
              Session Occupancy &amp; Attendance Rates
            </h3>
          </div>
          <table className="w-full min-w-[540px] text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-[#f5edf7] font-bold uppercase text-[#5a1b63]">
                <th className="px-3.5 py-2">Session</th>
                <th className="px-3.5 py-2">Category</th>
                <th className="px-3.5 py-2">Booked / Cap</th>
                <th className="px-3.5 py-2">Fill Rate</th>
                <th className="px-3.5 py-2">Attended</th>
                <th className="px-3.5 py-2">Show-Up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sessionsSummary.map((s) => (
                <tr key={s.id}>
                  <td className="px-3.5 py-2.5 font-semibold text-[#002855]">
                    {s.name}
                  </td>
                  <td className="px-3.5 py-2.5 text-muted-foreground">
                    {s.category}
                  </td>
                  <td className="px-3.5 py-2.5">
                    {s.booked} / {s.capacity}
                  </td>
                  <td className="px-3.5 py-2.5 font-semibold text-[#772583]">
                    {s.fillRate}%
                  </td>
                  <td className="px-3.5 py-2.5">{s.attended}</td>
                  <td className="px-3.5 py-2.5 font-semibold text-[#1e6b0a]">
                    {s.attendanceRate}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Staff Accountability Breakdown */}
      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <ShieldCheck className="h-4 w-4 text-[#772583]" aria-hidden="true" />
          <h3 className="font-heading text-sm font-bold text-[#002855]">
            Staff Action Accountability
          </h3>
        </div>
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-[#f5edf7] font-bold uppercase text-[#5a1b63]">
              <th className="px-3.5 py-2">Staff Member</th>
              <th className="px-3.5 py-2">Approvals</th>
              <th className="px-3.5 py-2">Rejections</th>
              <th className="px-3.5 py-2">Check-Ins</th>
              <th className="px-3.5 py-2">Session Confirms</th>
              <th className="px-3.5 py-2">Catering</th>
              <th className="px-3.5 py-2">Total Logged</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {staffAccountability.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-6 text-center text-muted-foreground"
                >
                  No actions recorded yet.
                </td>
              </tr>
            ) : (
              staffAccountability.map((row) => (
                <tr key={row.actorName}>
                  <td className="px-3.5 py-2.5 font-semibold text-[#002855]">
                    {row.actorName}
                  </td>
                  <td className="px-3.5 py-2.5">{row.approvals}</td>
                  <td className="px-3.5 py-2.5 text-[#ba0c2f]">
                    {row.rejections}
                  </td>
                  <td className="px-3.5 py-2.5 text-[#1e6b0a]">
                    {row.checkIns}
                  </td>
                  <td className="px-3.5 py-2.5">{row.sessionConfirmations}</td>
                  <td className="px-3.5 py-2.5">{row.cateringActions}</td>
                  <td className="px-3.5 py-2.5 font-bold">{row.totalActions}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Filterable Audit Log (Master Admin & Lead) */}
      {stats.canViewAuditLog && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#772583]" aria-hidden="true" />
              <h3 className="font-heading text-sm font-bold text-[#002855]">
                Action Audit Log (Latest 250)
              </h3>
            </div>
            <div className="min-w-0 sm:w-64">
              <SearchableSelect
                ariaLabel="Filter audit log by action"
                value={auditFilter}
                clearValue="all"
                onChange={(val) => setAuditFilter(val || "all")}
                placeholder="All Actions"
                options={[
                  {
                    value: "all",
                    label: `All Actions (${stats.auditLogs.length})`,
                  },
                  ...auditActions.map((act) => ({
                    value: act,
                    label: act,
                  })),
                ]}
              />
            </div>
          </div>

          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-[#f8f9fb] font-bold uppercase text-muted-foreground">
                <th className="px-3.5 py-2">When (Cairo)</th>
                <th className="px-3.5 py-2">Actor</th>
                <th className="px-3.5 py-2">Action</th>
                <th className="px-3.5 py-2">Target</th>
                <th className="px-3.5 py-2">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-6 text-center text-muted-foreground"
                  >
                    No audit entries matching this filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#f8f9fb]">
                    <td className="whitespace-nowrap px-3.5 py-2 text-muted-foreground">
                      {formatDisplayDateTime(log.createdAt)}
                    </td>
                    <td className="px-3.5 py-2 font-semibold text-[#002855]">
                      {log.actorName}
                    </td>
                    <td className="px-3.5 py-2">
                      <code className="rounded bg-[#f5edf7] px-1.5 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                        {log.action}
                      </code>
                    </td>
                    <td className="px-3.5 py-2">
                      {log.targetLabel || log.targetId}
                    </td>
                    <td className="max-w-xs truncate px-3.5 py-2 font-mono text-[11px] text-muted-foreground">
                      {Object.keys(log.metadata ?? {}).length > 0
                        ? JSON.stringify(log.metadata)
                        : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
