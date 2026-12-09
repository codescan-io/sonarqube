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
  DropdownMenu,
  DropdownMenuAlign,
  IconDownload,
  Text,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';
import {
  LargeCenteredLayout,
  PageContentFontWrapper,
  Title,
  ToggleButton,
  getTabId,
  getTabPanelId,
} from '~design-system';
import NotFound from '../../../app/components/NotFound';
import handleRequiredAuthorization from '../../../app/utils/handleRequiredAuthorization';
import { translate } from '../../../helpers/l10n';
import { Organization } from '../../../types/types';
import { withOrganizationContext } from '../../organizations/OrganizationContext';
import { REPORT_GROUPS } from '../governance';
import { ANALYTICS_PERIODS, AnalyticsPeriod, parsePeriod } from '../period';
import {
  ANALYTICS_TABS,
  AnalyticsSection,
  AnalyticsTab,
  FULL_REPORT,
  ReportKind,
  SECTION_TABS,
  hasPeriod,
  sectionId,
} from '../report';
import { scrollBelowHeader, sectionScrollOffset } from '../scroll';
import useAnalyticsEnabled from '../useAnalyticsEnabled';
import { canViewAnalytics } from '../utils';
import AnalyticsReport, { tabContent } from './AnalyticsReport';
import AnalyticsSidebar from './AnalyticsSidebar';
import ExecutiveBrief from './ExecutiveBrief';
import GovernanceDashboard from './GovernanceDashboard';
import { NO_SCAN_SELECTION, ScanSelection } from './ScanComparisonPanel';

const PAGE_ID = 'analytics-page';
const TAB_PARAM = 'tab';
const SECTION_PARAM = 'section';
/** How long a section may take to appear, while its tab loads, before scrolling to it is given up. */
const SECTION_WAIT_MS = 10_000;
/** A section this close to its place below the sticky header is where it should be. */
const SCROLL_TOLERANCE_PX = 4;
/** Input showing the user has taken over scrolling, after which the section is no longer followed. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/** Whether the window is scrolled as far down as it goes, so a section lower down cannot get any higher. */
function atPageBottom() {
  const root = document.documentElement;
  return window.innerHeight + window.scrollY >= root.scrollHeight - SCROLL_TOLERANCE_PX;
}

/**
 * Scrolls to a section once it is on the page: right away when its tab is already shown, else as soon as the tab has
 * loaded far enough to render it. A tab picked without a section opens at the start of the page.
 */
function useScrollToSection(section: AnalyticsSection | undefined, request: number) {
  React.useEffect(() => {
    if (section === undefined) {
      // a tab picked from the side panel or a tile opens at the start of the page, wherever the previous one was
      // scrolled to; the first render keeps the position the browser restored
      if (request > 0) {
        document.documentElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
      return undefined;
    }
    // A section can render before the panels above it have loaded; when they do, it moves down. So the page is followed
    // until nothing on it is loading, and scrolled again whenever the section has moved away; never once the user
    // scrolls or interacts, and never past the bottom of the page.
    // only what loads on the analytics page counts: a busy element elsewhere does not move the section
    const settled = () =>
      (document.getElementById(PAGE_ID)?.querySelector('[aria-busy="true"]') ?? null) === null;
    const scroll = () => {
      const target = document.getElementById(sectionId(section));
      if (target === null) {
        return false;
      }
      const { top } = target.getBoundingClientRect();
      const offset = sectionScrollOffset();
      const reachable = top < offset || !atPageBottom();
      if (Math.abs(top - offset) > SCROLL_TOLERANCE_PX && reachable) {
        scrollBelowHeader(target);
      }
      return true;
    };
    if (scroll() && settled()) {
      return undefined;
    }
    const observer = new MutationObserver(() => {
      if (scroll() && settled()) {
        stop();
      }
    });
    const timeout = setTimeout(() => stop(), SECTION_WAIT_MS);

    function stop() {
      observer.disconnect();
      clearTimeout(timeout);
      USER_SCROLL_EVENTS.forEach((type) => window.removeEventListener(type, stop));
    }

    USER_SCROLL_EVENTS.forEach((type) =>
      window.addEventListener(type, stop, { passive: true, once: true }),
    );
    observer.observe(document.body, {
      attributeFilter: ['aria-busy'],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return stop;
  }, [section, request]);
}

const PERIOD_PARAM = 'period';
// Links made before the governance reports joined the dashboard keep working.
const LEGACY_TABS: Record<string, AnalyticsTab> = { reports: AnalyticsTab.Governance };

/** What each tab says about its period, next to the period picker. */
const PERIOD_HINTS: Partial<Record<AnalyticsTab, string>> = {
  [AnalyticsTab.Risk]: 'analytics.quality.main_branch_hint',
  [AnalyticsTab.Governance]: 'analytics.quality.main_branch_hint',
  [AnalyticsTab.Activity]: 'analytics.activity.compared_hint',
};

interface Props {
  organization?: Organization;
}

/** The tab a URL asks for, under its current or legacy name; the summary when it names none. */
function resolveTab(requested: string) {
  return (
    ANALYTICS_TABS.find((value) => value === requested) ??
    LEGACY_TABS[requested] ??
    AnalyticsTab.Summary
  );
}

/** The section a URL asks for, as long as it belongs to the tab shown. */
function resolveSection(requested: string | null, tab: AnalyticsTab) {
  return Object.values(AnalyticsSection).find(
    (value) => value === requested && SECTION_TABS[value] === tab,
  );
}

/** The tab as a URL parameter: none for the summary, the landing tab. */
function tabParam(tab: AnalyticsTab) {
  return tab === AnalyticsTab.Summary ? undefined : tab;
}

/** Sets a URL parameter, or removes it when it has no value. */
function setOrDelete(params: URLSearchParams, key: string, value: string | undefined) {
  if (value === undefined) {
    params.delete(key);
  } else {
    params.set(key, value);
  }
}

export function AnalyticsApp({ organization }: Readonly<Props>) {
  const { enabled, loading } = useAnalyticsEnabled();
  const allowed = canViewAnalytics(organization);
  const [searchParams, setSearchParams] = useSearchParams();
  // The tab and the period live in the URL, so a link shows the same page.
  // The summary is the landing tab: the one-page overview first, the detail one click away.
  const tab = resolveTab(searchParams.get(TAB_PARAM) ?? '');
  const period = parsePeriod(searchParams.get(PERIOD_PARAM));

  const setParam = (key: string, value: string | undefined) =>
    setSearchParams(
      (params) => {
        setOrDelete(params, key, value);
        return params;
      },
      { replace: true },
    );
  const section = resolveSection(searchParams.get(SECTION_PARAM), tab);
  // Counts the clicks, so picking the same section again scrolls back to it.
  const [scrollRequest, setScrollRequest] = React.useState(0);
  const navigate = (value: AnalyticsTab, target?: AnalyticsSection) => {
    setSearchParams(
      (params) => {
        setOrDelete(params, TAB_PARAM, tabParam(value));
        setOrDelete(params, SECTION_PARAM, target);
        return params;
      },
      { replace: true },
    );
    setScrollRequest((count) => count + 1);
  };
  const changeTab = (value: AnalyticsTab) => navigate(value);
  useScrollToSection(section, scrollRequest);
  const changePeriod = (value: AnalyticsPeriod) => setParam(PERIOD_PARAM, String(value));

  const [report, setReport] = React.useState<ReportKind>();
  const closeReport = React.useCallback(() => setReport(undefined), []);
  // Kept by the page, so the comparison picked on screen is the one in the PDF.
  const [scan, setScan] = React.useState<ScanSelection>(NO_SCAN_SELECTION);

  // The permission check only counts once the feature is known to be on: with the flag off the page does not exist.
  React.useEffect(() => {
    if (enabled && !allowed) {
      handleRequiredAuthorization();
    }
  }, [enabled, allowed]);

  if (loading) {
    return null;
  }

  if (!enabled) {
    return <NotFound />;
  }

  if (!allowed || !organization) {
    return null;
  }

  return (
    <LargeCenteredLayout id={PAGE_ID}>
      <PageContentFontWrapper className="sw-my-4 sw-typo-default">
        <Helmet defer={false} title={translate('analytics.page')} />
        <header className="sw-mb-6 sw-flex sw-items-center sw-justify-between sw-gap-4">
          <Title className="sw-mb-0">{translate('analytics.page')}</Title>
          {report === undefined && <DownloadMenu onDownload={setReport} tab={tab} />}
        </header>
        {report !== undefined ? (
          <AnalyticsReport
            kind={report}
            onDone={closeReport}
            organization={organization.kee}
            organizationName={organization.name}
            period={period}
            scan={scan}
          />
        ) : (
          <div className="sw-flex sw-items-start sw-gap-6">
            <AnalyticsSidebar
              onDownload={setReport}
              onNavigate={navigate}
              section={section}
              tab={tab}
            />
            <div
              aria-labelledby={getTabId(tab)}
              className="sw-flex-1 sw-min-w-0"
              id={getTabPanelId(tab)}
              role="region"
            >
              {hasPeriod(tab) && <PeriodPicker onChange={changePeriod} period={period} tab={tab} />}
              <TabContent
                onOpen={changeTab}
                onScanChange={setScan}
                organization={organization.kee}
                period={period}
                scan={scan}
                tab={tab}
              />
            </div>
          </div>
        )}
      </PageContentFontWrapper>
    </LargeCenteredLayout>
  );
}

/** The menu that downloads the tab shown, every tab, or one of the governance reports, as a PDF. */
function DownloadMenu({
  onDownload,
  tab,
}: Readonly<{ onDownload: (kind: ReportKind) => void; tab: AnalyticsTab }>) {
  return (
    <span className="sw-flex sw-items-center sw-gap-4">
      <DropdownMenu.Root
        align={DropdownMenuAlign.End}
        items={
          <>
            <DropdownMenu.ItemButton onClick={() => onDownload(tab)}>
              {translate('analytics.report.download.tab')}
            </DropdownMenu.ItemButton>
            <DropdownMenu.ItemButton onClick={() => onDownload(FULL_REPORT)}>
              {translate('analytics.report.download.all')}
            </DropdownMenu.ItemButton>
            <DropdownMenu.Separator />
            <DropdownMenu.GroupLabel>
              {translate('analytics.report.download.reports')}
            </DropdownMenu.GroupLabel>
            {REPORT_GROUPS.map((group) => (
              <DropdownMenu.ItemButton key={group} onClick={() => onDownload(group)}>
                {translate('analytics.governance.group', group)}
              </DropdownMenu.ItemButton>
            ))}
          </>
        }
      >
        <Button prefix={<IconDownload />}>{translate('analytics.report.download')}</Button>
      </DropdownMenu.Root>
    </span>
  );
}

/** The period picker of a tab, with what the tab says about its period. */
function PeriodPicker({
  onChange,
  period,
  tab,
}: Readonly<{
  onChange: (value: AnalyticsPeriod) => void;
  period: AnalyticsPeriod;
  tab: AnalyticsTab;
}>) {
  const hint = PERIOD_HINTS[tab];
  return (
    <div className="sw-flex sw-items-center sw-gap-4 sw-mb-6">
      <ToggleButton
        label={translate('analytics.activity.period')}
        onChange={onChange}
        options={ANALYTICS_PERIODS.map((days) => ({
          label: translate('analytics.quality.period', String(days)),
          value: days,
        }))}
        value={period}
      />
      {hint && <Text isSubdued>{translate(hint)}</Text>}
    </div>
  );
}

/** What a tab shows: the summary and governance tabs are wired to the page; every other tab renders on its own. */
function TabContent({
  onOpen,
  onScanChange,
  organization,
  period,
  scan,
  tab,
}: Readonly<{
  onOpen: (tab: AnalyticsTab) => void;
  onScanChange: (scan: ScanSelection) => void;
  organization: string;
  period: AnalyticsPeriod;
  scan: ScanSelection;
  tab: AnalyticsTab;
}>) {
  if (tab === AnalyticsTab.Summary) {
    return <ExecutiveBrief onOpen={onOpen} organization={organization} period={period} />;
  }
  if (tab === AnalyticsTab.Governance) {
    return (
      <GovernanceDashboard
        onScanChange={onScanChange}
        organization={organization}
        period={period}
        scan={scan}
      />
    );
  }
  return <>{tabContent(tab, organization, period)}</>;
}

export default withOrganizationContext(AnalyticsApp);
