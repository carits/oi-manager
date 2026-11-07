"use client";
import { useAuth } from '@/features/auth'
import { MyProblemCollaborations } from '@/features/problem'
import { publicErrorMessage } from '@/lib/humanErrors'
import { useUrlQuery } from '@/hooks/useUrlQuery'

import { useCallback, useEffect, useRef, useState } from "react";
import { ContributionTasks } from './ContributionTasks'
import { PageFrame } from "@/components/ui/PageFrame";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
import {
  TableRoot,
  TableHead,
  TableBody,
  TableRow,
  TableHeaderCell,
  TableCell,
} from "@/components/ui/TablePrimitives";
import type { ContributionEvent, ContributionSummary } from "@oi-manager/contracts";
import { getContributionSummary, listMyContributionEvents } from "../api/contributionApi";
import {
  contributionRewardPresentation,
  contributionScoreLabel,
  contributionStatusPresentation,
  contributionTypeLabel,
} from "./contribution-display";
import styles from "./ContributionPage.module.css";

export function ContributionPage() {
  const { sessionKey } = useAuth()
  return <ContributionPageContent key={sessionKey} />
}

function ContributionPageContent() {
  const { searchParams, updateQuery } = useUrlQuery()
  const tab: 'tasks' | 'rewards' = searchParams.get('tab') === 'rewards' ? 'rewards' : 'tasks'
  const [summary, setSummary] = useState<ContributionSummary | null>(null),
    [events, setEvents] = useState<ContributionEvent[]>([]),
    [eventsLoaded, setEventsLoaded] = useState(false),
    [page, setPage] = useState(() => Math.max(1, Number(searchParams.get('page') || 1) || 1)),
    [pageSize, setPageSize] = useState(() => [10, 20, 50, 100].includes(Number(searchParams.get('pageSize'))) ? Number(searchParams.get('pageSize')) : 20),
    [total, setTotal] = useState(0),
    [totalPages, setTotalPages] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const requestSequence = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    setError("");
    const [summaryResult, eventResult] = await Promise.allSettled([
      getContributionSummary(),
      listMyContributionEvents({ page, pageSize }),
    ]);
    if (sequence !== requestSequence.current) return;
    const errors: string[] = [];
    if (summaryResult.status === "fulfilled")
      setSummary(summaryResult.value);
    else {
      setSummary(null);
      errors.push(publicErrorMessage(summaryResult.reason, "贡献摘要加载失败"));
    }
    if (eventResult.status === "fulfilled") {
      setEvents(eventResult.value.items);
      setEventsLoaded(true);
      setTotal(eventResult.value.total);
      setTotalPages(eventResult.value.totalPages);
    } else {
      setEvents([]);
      setEventsLoaded(false);
      setTotal(0);
      setTotalPages(0);
      errors.push(publicErrorMessage(eventResult.reason, "贡献记录加载失败"));
    }
    setError([...new Set(errors)].join("；"));
    setLoading(false);
  }, [page, pageSize]);
  useEffect(() => {
    if (tab !== 'rewards') return;
    void load();
    return () => {
      requestSequence.current += 1;
    };
  }, [load, tab]);
  return (
    <PageFrame width="reading">
      <div className={styles.stack}>
        <PageHeader
          title="我的贡献"
          description="查看程序、数据贡献与 Hack 的处理进度；审核启用、贡献认可和奖励结算分别记录。"
        />
        <div role="tablist" aria-label="我的贡献"><Button variant={tab === 'tasks' ? 'primary' : 'ghost'} role="tab" aria-selected={tab === 'tasks'} onClick={() => updateQuery({ tab: null })}>我的任务</Button><Button variant={tab === 'rewards' ? 'primary' : 'ghost'} role="tab" aria-selected={tab === 'rewards'} onClick={() => updateQuery({ tab: 'rewards', page: null })}>奖励记录</Button></div>
        <div hidden={tab !== 'tasks'}><MyProblemCollaborations /><ContributionTasks active={tab === 'tasks'} /></div>
        <div hidden={tab !== 'rewards'}>
        <div className={styles.summary}>
          <article>
            <span>贡献等级</span>
            <strong>{summary?.level || "—"}</strong>
          </article>
          <article>
            <span>贡献值</span>
            <strong>{summary ? summary.contributionScore : "—"}</strong>
          </article>
          <article>
            <span>已采纳贡献</span>
            <strong>{summary ? summary.eventCount : "—"}</strong>
          </article>
        </div>
        {error && (
          <div className={styles.loadError} role="alert">
            <span>{error}</span>
            <Button size="sm" variant="outline" loading={loading} onClick={() => void load()}>
              重新加载
            </Button>
          </div>
        )}
        <div className={styles.tableWrap}>
          {eventsLoaded && events.length ? (
            <TableRoot>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>时间</TableHeaderCell>
                  <TableHeaderCell>类型</TableHeaderCell>
                  <TableHeaderCell>状态</TableHeaderCell>
                  <TableHeaderCell>贡献归属</TableHeaderCell>
                  <TableHeaderCell>贡献值</TableHeaderCell>
                  <TableHeaderCell>Carits 奖励</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {events.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      {formatContributionTime(item)}
                    </TableCell>
                    <TableCell>{contributionTypeLabel(item.type)}</TableCell>
                    <TableCell>
                      <span className={styles.statusCell}>
                        <StatusBadge variant={contributionStatusPresentation(item.status).variant}>
                          {contributionStatusPresentation(item.status).label}
                        </StatusBadge>
                        {item.revokeReason && <small>{item.revokeReason}</small>}
                      </span>
                    </TableCell>
                    <TableCell>{item.Attribution?.Organization?.name || "个人贡献"}</TableCell>
                    <TableCell>{contributionScoreLabel(item.status, item.score)}</TableCell>
                    <TableCell>
                      <StatusBadge
                        variant={contributionRewardPresentation(item.status, item.RewardDelivery).variant}
                      >
                        {contributionRewardPresentation(item.status, item.RewardDelivery).label}
                      </StatusBadge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </TableRoot>
          ) : loading ? (
            <p className={styles.empty}>正在加载贡献记录…</p>
          ) : eventsLoaded ? (
            <p className={styles.empty}>暂无贡献记录</p>
          ) : (
            <p className={styles.empty}>贡献记录暂时无法显示，请重新加载。</p>
          )}
        </div>
        {eventsLoaded && total > 0 && (
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            total={total}
            pageSize={pageSize}
            onPageChange={(nextPage) => { setPage(nextPage); updateQuery({ page: nextPage > 1 ? String(nextPage) : null }) }}
            onPageSizeChange={(nextPageSize) => {
              setPageSize(nextPageSize);
              setPage(1);
              updateQuery({ page: null, pageSize: nextPageSize === 20 ? null : String(nextPageSize) });
            }}
            pageSizeOptions={[10, 20, 50, 100]}
          />
        )}
        </div>
      </div>
    </PageFrame>
  );
}

function formatContributionTime(item: ContributionEvent) {
  const value = item.displayAt || item.acceptedAt || item.occurredAt
  return value ? new Date(value).toLocaleString("zh-CN") : "时间待补录"
}
