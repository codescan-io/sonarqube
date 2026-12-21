/*
 * SonarQube
 * Copyright (C) 2009-2024 SonarSource SA
 * mailto:info AT sonarsource DOT com
 *
 * This program is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program; if not, write to the Free Software Foundation,
 * Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */

import {
  Button,
  ButtonVariety,
  InputSize,
  Select,
  Text,
  TextSize,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { ContentCell, NumericalCell, Table, TableRow } from '~design-system';
import { formatMeasure } from '~sonar-aligned/helpers/measures';
import { MetricType } from '~sonar-aligned/types/metrics';
import {
  AuditChange,
  AuditRequest,
  AuditUserActivity,
  getIssueAudit,
} from '../../../api/analytics';
import DateFormatter from '../../../components/intl/DateFormatter';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { exportFileName, fetchAllPages } from '../csv';
import { AUDIT_SUMMARY_ACTIONS, auditTable, auditUsersTable, userLabel } from '../governance';
import { usePeriodEnd } from '../period';
import { scopeParam, useProjectScope } from '../projectScope';
import { useIsReport } from '../report';
import { SECTION_FILTERS, getSectionFilters, setSectionFilters } from '../sectionFilters';
import { periodRequest, useLoaded } from '../useLoaded';
import ChartCard from './charts/ChartCard';
import { DashboardSkeleton, LoadError, SkeletonBlock } from './DashboardStates';
import ExportCsvButton from './ExportCsvButton';
import IssueLocationLink from './IssueLocationLink';
import Pagination, { PAGE_SIZES } from './Pagination';

const ALL_CATEGORIES = 'STATUS,SEVERITY,COMMENT,EXCEPTION_REASON';
const CATEGORIES = ['STATUS', 'SEVERITY', 'COMMENT', 'EXCEPTION_REASON'];

function readAuditFilters(): { category: string | null; user: string | null } {
  const stored = getSectionFilters(SECTION_FILTERS.audit, {
    category: null as string | null,
    user: null as string | null,
  });
  const category =
    typeof stored.category === 'string' && CATEGORIES.includes(stored.category)
      ? stored.category
      : null;
  const user = typeof stored.user === 'string' && stored.user !== '' ? stored.user : null;
  return { category, user };
}

/** Logins that can be picked, analysis excluded. The full list leads; the current result fills any gap. */
function auditUserOptions(everyone: AuditUserActivity[] | undefined, users: AuditUserActivity[]) {
  const seen = new Set<string>();
  const options: Array<{ label: string; value: string }> = [];
  for (const user of [...(everyone ?? []), ...users]) {
    if (user.login !== undefined && !seen.has(user.login)) {
      seen.add(user.login);
      options.push({
        label: userLabel({ login: user.login, name: user.name }),
        value: user.login,
      });
    }
  }
  return options;
}

const USERS_SHOWN = 10;
const CHANGE_COLUMNS = ['13%', '15%', '22%', '28%', '22%'];
/** Message keys shared by the tables and their CSV export. */
const AUDIT_ANALYSIS = 'analytics.governance.audit.analysis';
const AUDIT_USER = 'analytics.governance.audit.user';

/** Who accepted, dismissed, reopened, reclassified or commented on which finding, and when. */
export default function AuditTrailPanel({
  organization,
  period,
}: Readonly<{ organization: string; period: number }>) {
  const isReport = useIsReport();
  // The report hides these menus, so it lists every change and does not overwrite the remembered choice.
  const [category, setCategory] = React.useState<string | null>(() =>
    isReport ? null : readAuditFilters().category,
  );
  const [user, setUser] = React.useState<string | null>(() =>
    isReport ? null : readAuditFilters().user,
  );
  React.useEffect(() => {
    if (!isReport) {
      setSectionFilters(SECTION_FILTERS.audit, { category, user });
    }
  }, [category, isReport, user]);
  // The page is kept with the request it was picked for: a new request starts on page 1 straight away, with no load of
  // the old page first.
  const [paging, setPaging] = React.useState<{ page: number; request?: AuditRequest }>({ page: 1 });
  const [pageSize, setPageSize] = React.useState<number>(PAGE_SIZES[0]);

  const project = useProjectScope();
  const end = usePeriodEnd();
  const request = React.useMemo<AuditRequest>(() => {
    const { from, timeZone, to } = periodRequest(period, end);
    return {
      organization,
      from,
      to,
      timeZone,
      categories: category ?? ALL_CATEGORIES,
      user: user ?? undefined,
      ...scopeParam(project),
    };
  }, [organization, period, end, category, user, project]);

  const page = paging.request === request ? paging.page : 1;

  // The user filter lists everyone active over the period, whichever user is picked. With no user picked, the list
  // itself sums up everyone, so it is asked for separately only once a user is picked. Each answer updates the list
  // only while it still matches what is shown: until then, the previous list stands in.
  const [everyone, setEveryone] = React.useState<AuditUserActivity[]>();
  const shownRequest = React.useRef(request);
  shownRequest.current = request;

  const { data, error, loading, reload } = useLoaded(
    () =>
      getIssueAudit({ ...request, p: page, ps: pageSize }).then((result) => {
        if (request.user === undefined && shownRequest.current === request) {
          setEveryone(result.users);
        }
        return result;
      }),
    [request, page, pageSize],
  );
  const filtered = request.user !== undefined;
  useLoaded(
    () =>
      filtered
        ? getIssueAudit({ ...request, user: undefined, ps: 1 }).then(({ users }) => {
            const shown = shownRequest.current;
            if (shown.user !== undefined && sameScope(shown, request)) {
              setEveryone(users);
            }
          })
        : Promise.resolve(),
    [request.organization, request.from, request.categories, filtered],
  );

  const exportAll = async () => {
    const { items, truncated } = await fetchAllPages((p, ps) =>
      getIssueAudit({ ...request, p, ps }).then((r) => ({ items: r.changes, paging: r.paging })),
    );
    return { ...auditTable(items), truncated };
  };

  if (data === undefined) {
    return error ? <PanelError onRetry={reload} /> : <AuditSkeleton />;
  }

  return (
    <div
      aria-busy={loading}
      className={`sw-grid sw-grid-cols-12 sw-gap-6 ${loading ? 'sw-opacity-50' : ''}`}
    >
      {error && (
        <div className="sw-col-span-12">
          <PanelError onRetry={reload} retrying={loading} />
        </div>
      )}
      <ChartCard
        action={
          <ExportCsvButton
            fileName={exportFileName('audit-by-user', organization)}
            getTable={() => auditUsersTable(data.users, translate(AUDIT_ANALYSIS))}
          />
        }
        className="sw-col-span-12"
        description={translate('analytics.governance.audit.users.description')}
        title={translate('analytics.governance.audit.users')}
      >
        <UsersTable users={data.users} />
      </ChartCard>

      <ChartCard
        action={
          <span className="sw-flex sw-flex-wrap sw-items-center sw-gap-3">
            {!isReport && (
              <>
                <Select
                  ariaLabel={translate('analytics.governance.audit.category')}
                  className="sw-w-abs-200"
                  data={CATEGORIES.map((value) => ({
                    value,
                    label: translate('analytics.governance.audit.category', value),
                  }))}
                  onChange={setCategory}
                  placeholder={translate('analytics.governance.audit.all_changes')}
                  size={InputSize.Medium}
                  value={category}
                />
                <Select
                  ariaLabel={translate(AUDIT_USER)}
                  className="sw-w-abs-200"
                  data={auditUserOptions(everyone, data.users)}
                  isSearchable
                  onChange={setUser}
                  placeholder={translate('analytics.governance.audit.all_users')}
                  size={InputSize.Medium}
                  value={user}
                />
              </>
            )}
            <ExportCsvButton
              fileName={exportFileName('audit-trail', organization)}
              getTable={exportAll}
            />
          </span>
        }
        className="sw-col-span-12"
        description={translate('analytics.governance.audit.description')}
        title={translate('analytics.governance.audit')}
      >
        {data.changes.length === 0 ? (
          <Text isSubdued>{translate('analytics.governance.audit.none')}</Text>
        ) : (
          <ChangesTable changes={data.changes} />
        )}
        <Pagination
          onChange={(p, ps) => {
            setPaging({ page: p, request });
            setPageSize(ps);
          }}
          page={page}
          pageSize={pageSize}
          serverPaged
          total={data.paging.total}
        />
      </ChartCard>
    </div>
  );
}

/** Whether two requests select the same changes, whoever made them. */
function sameScope(a: AuditRequest, b: AuditRequest) {
  return (
    a.organization === b.organization &&
    a.from === b.from &&
    a.timeZone === b.timeZone &&
    a.categories === b.categories &&
    a.project === b.project
  );
}

function UsersTable({ users }: Readonly<{ users: AuditUserActivity[] }>) {
  const isReport = useIsReport();
  const [expanded, setExpanded] = React.useState(false);
  const integer = (value: number) => formatMeasure(value, MetricType.Integer);
  // Highest total first, as the server returns them. Slicing does not reorder.
  const shown = expanded || isReport ? users : users.slice(0, USERS_SHOWN);
  // Only columns that someone used: Total then equals the sum of what is on screen.
  const columns = AUDIT_SUMMARY_ACTIONS.filter((action) =>
    users.some((user) => (user.actions[action] ?? 0) > 0),
  );
  if (users.length === 0) {
    return <Text isSubdued>{translate('analytics.governance.audit.none')}</Text>;
  }
  const widths = ['22%', '10%', ...columns.map(() => `${68 / Math.max(columns.length, 1)}%`)];
  return (
    <>
      {/* fixed layout, as the changes table: a long user name is cut short (whole on hover) rather than widening its
          column at the expense of the counts */}
      <Table
        className="sw-table-fixed"
        columnCount={widths.length}
        columnWidths={widths}
        header={
          <TableRow>
            <ContentCell>{translate(AUDIT_USER)}</ContentCell>
            <NumericalCell>{translate('analytics.governance.total')}</NumericalCell>
            {columns.map((action) => (
              <NumericalCell key={action}>
                {translate('analytics.governance.audit.action', action.toUpperCase())}
              </NumericalCell>
            ))}
          </TableRow>
        }
      >
        {shown.map((user) => (
          <TableRow key={user.login ?? ''}>
            <ContentCell>
              {user.login ? (
                <span
                  className="sw-block sw-min-w-0 sw-truncate"
                  title={userLabel({ login: user.login, name: user.name })}
                >
                  {userLabel({ login: user.login, name: user.name })}
                </span>
              ) : (
                <Text isSubdued>{translate(AUDIT_ANALYSIS)}</Text>
              )}
            </ContentCell>
            <NumericalCell>{integer(user.total)}</NumericalCell>
            {columns.map((action) => (
              <NumericalCell key={action}>{integer(user.actions[action] ?? 0)}</NumericalCell>
            ))}
          </TableRow>
        ))}
      </Table>
      {!isReport && users.length > USERS_SHOWN && (
        <div className="sw-flex sw-justify-center sw-mt-3">
          <Button onClick={() => setExpanded(!expanded)} variety={ButtonVariety.DefaultGhost}>
            {expanded
              ? translate('analytics.governance.show_less')
              : translateWithParameters('analytics.governance.show_all', users.length)}
          </Button>
        </div>
      )}
    </>
  );
}

/** A severity as changed: an issue severity, or the severity of one software quality impact, as `SECURITY:HIGH`. */
function severityLabel(value: string) {
  const [quality, impactSeverity] = value.split(':');
  return impactSeverity === undefined
    ? translate('severity', value)
    : `${translate('software_quality', quality)} ${translate('severity_impact', impactSeverity)}`;
}

function actionDetail(change: AuditChange) {
  if (change.action === 'SEVERITY_CHANGED' && change.from && change.to) {
    return `${severityLabel(change.from)} → ${severityLabel(change.to)}`;
  }
  if (change.action === 'STATUS_CHANGED' && change.to) {
    return `${change.from ?? ''} → ${change.to}`;
  }
  return change.text;
}

/** Newest first: the order the server returns, kept as-is. */
function ChangesTable({ changes }: Readonly<{ changes: AuditChange[] }>) {
  return (
    // fixed layout: the columns keep their widths, so a long file path is cut short (whole on hover) rather than
    // widening the issue column at the expense of the rule column
    <Table
      className="sw-table-fixed"
      columnCount={CHANGE_COLUMNS.length}
      columnWidths={CHANGE_COLUMNS}
      header={
        <TableRow>
          <ContentCell>{translate('analytics.governance.audit.date')}</ContentCell>
          <ContentCell>{translate(AUDIT_USER)}</ContentCell>
          <ContentCell>{translate('analytics.governance.audit.change')}</ContentCell>
          <ContentCell>{translate('analytics.governance.issue')}</ContentCell>
          <ContentCell>{translate('analytics.quality.rule')}</ContentCell>
        </TableRow>
      }
    >
      {changes.map((change) => {
        const detail = actionDetail(change);
        return (
          <TableRow key={change.id}>
            <ContentCell className="sw-whitespace-nowrap">
              <DateFormatter date={change.date} long={false} />
            </ContentCell>
            <ContentCell>
              {change.user ? (
                userLabel(change.user)
              ) : (
                <Text isSubdued>{translate(AUDIT_ANALYSIS)}</Text>
              )}
            </ContentCell>
            <ContentCell>
              <span className="sw-flex sw-flex-col sw-min-w-0">
                <span>{translate('analytics.governance.audit.action', change.action)}</span>
                {detail && (
                  <Text className="sw-line-clamp-2" isSubdued size={TextSize.Small}>
                    {detail}
                  </Text>
                )}
              </span>
            </ContentCell>
            <ContentCell className="sw-min-w-0">
              <span className="sw-flex sw-flex-col sw-min-w-0">
                <IssueLocationLink issue={change} />
                {change.message ? (
                  <Text className="sw-line-clamp-2" isSubdued size={TextSize.Small}>
                    {change.message}
                  </Text>
                ) : null}
              </span>
            </ContentCell>
            <ContentCell>
              <span className="sw-min-w-0 sw-break-words">
                {change.ruleName ?? change.rule ?? '—'}
              </span>
            </ContentCell>
          </TableRow>
        );
      })}
    </Table>
  );
}

function PanelError(props: Readonly<{ onRetry: () => void; retrying?: boolean }>) {
  return <LoadError message={translate('analytics.governance.audit.load_error')} {...props} />;
}

/** Activity by user, then the changes, while they load. */
function AuditSkeleton() {
  return (
    <DashboardSkeleton>
      <div className="sw-flex sw-flex-col sw-gap-6">
        <SkeletonBlock style={{ height: 280 }} />
        <SkeletonBlock style={{ height: 400 }} />
      </div>
    </DashboardSkeleton>
  );
}
