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

import { useTheme } from '@emotion/react';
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
  themeColor,
} from '~design-system';
import NotFound from '../../../app/components/NotFound';
import handleRequiredAuthorization from '../../../app/utils/handleRequiredAuthorization';
import { translate } from '../../../helpers/l10n';
import { Organization } from '../../../types/types';
import { withOrganizationContext } from '../../organizations/OrganizationContext';
import { REPORT_GROUPS } from '../governance';
import {
  ANALYTICS_PERIODS,
  AnalyticsPeriod,
  CustomRange,
  FROM_PARAM,
  PeriodEndContext,
  TO_PARAM,
  parsePeriod,
  parseRange,
} from '../period';
import { PROJECT_PARAM, ProjectScopeContext } from '../projectScope';
import {
  ANALYTICS_TABS,
  AnalyticsSection,
  AnalyticsTab,
  FULL_REPORT,
  ReportKind,
  SECTION_TABS,
  TAB_SECTIONS,
  hasPeriod,
  sectionId,
} from '../report';
import {
  PERIOD_BAR_ID,
  SECTION_GAP_PX,
  cancelSmoothScroll,
  scrollBelowHeader,
  sectionScrollOffset,
  useSectionScrollSpy,
  useStickyTop,
} from '../scroll';
import useAnalyticsEnabled from '../useAnalyticsEnabled';
import { canViewAnalytics } from '../utils';
import AnalyticsReport, { tabContent } from './AnalyticsReport';
import AnalyticsSidebar from './AnalyticsSidebar';
import ExecutiveBrief from './ExecutiveBrief';
import { AdministrationReport, ComplianceReport } from './GovernanceDashboard';
import PeriodRangePicker from './PeriodRangePicker';
import ProjectScopePicker from './ProjectScopePicker';
import { NO_SCAN_SELECTION, ScanSelection } from './ScanComparisonPanel';

const PAGE_ID = 'analytics-page';
const TAB_PARAM = 'tab';
const SECTION_PARAM = 'section';
/** How long a section may take to appear, while its tab loads, before scrolling to it is given up. */
const SECTION_WAIT_MS = 10_000;
/** A section this close to its place below the sticky header is where it should be. */
const SCROLL_TOLERANCE_PX = 4;
/** Input showing the user has taken over scrolling, after which the section is no longer followed. */
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'touchmove', 'keydown'] as const;
/** How long a programmatic scroll may keep emitting scroll events before the user is assumed to have taken over. */
const PROGRAMMATIC_SCROLL_MS = 700;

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
  // The section chosen with this navigation, including Findings (`analytics-section-findings`). Scroll-spy highlight
  // is kept out of this hook so following the page as the user scrolls cannot pull them back to a section.
  const sectionRef = React.useRef(section);
  sectionRef.current = section;
  React.useEffect(() => {
    const section = sectionRef.current;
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
    // scrolls, and never past the bottom of the page.
    // only what loads on the analytics page counts: a busy element elsewhere does not move the section
    const page = document.getElementById(PAGE_ID);
    const settled = () => (page?.querySelector('[aria-busy="true"]') ?? null) === null;
    let following = true;
    let scrollingByUs = false;
    let releaseTimer: number | undefined;

    const releaseProgrammaticScroll = () => {
      scrollingByUs = false;
      if (releaseTimer !== undefined) {
        window.clearTimeout(releaseTimer);
        releaseTimer = undefined;
      }
    };

    const scroll = (smooth: boolean) => {
      const target = document.getElementById(sectionId(section));
      if (target === null) {
        return false;
      }
      const { top } = target.getBoundingClientRect();
      const offset = sectionScrollOffset();
      const reachable = top < offset || !atPageBottom();
      if (Math.abs(top - offset) > SCROLL_TOLERANCE_PX && reachable) {
        // A smooth scroll still in flight, then an instant correction, is the up-and-down bounce.
        // Mark the scroll as ours first: cancelSmoothScroll itself emits a scroll event.
        scrollingByUs = true;
        cancelSmoothScroll();
        scrollBelowHeader(target, smooth);
        if (releaseTimer !== undefined) {
          window.clearTimeout(releaseTimer);
        }
        releaseTimer = window.setTimeout(releaseProgrammaticScroll, PROGRAMMATIC_SCROLL_MS);
      }
      return true;
    };

    // Instant while panels are still loading: a smooth scroll started now would be interrupted by the next correction.
    if (scroll(!settled() ? false : true) && settled()) {
      return undefined;
    }
    const observer = new MutationObserver((mutations) => {
      if (!following) {
        return;
      }
      // aria-busy flips while Policy & Trend (and the other panels) reload. That does not move the section, and
      // scrolling on it jumps the page and closes the project menu. Only an added or removed node can move it.
      const layoutChanged = mutations.some((mutation) => mutation.type === 'childList');
      if (layoutChanged) {
        scroll(false);
      }
      if (document.getElementById(sectionId(section)) !== null && settled()) {
        stop();
      }
    });
    const timeout = setTimeout(() => stop(), SECTION_WAIT_MS);

    function stop() {
      following = false;
      observer.disconnect();
      clearTimeout(timeout);
      releaseProgrammaticScroll();
      USER_SCROLL_EVENTS.forEach((type) => window.removeEventListener(type, onUserScroll));
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('scrollend', releaseProgrammaticScroll);
    }

    function onUserScroll() {
      cancelSmoothScroll();
      stop();
    }

    function onScroll() {
      // Scrollbar drags do not emit wheel events. Ignore the scroll events our own correction produces.
      if (!scrollingByUs) {
        onUserScroll();
      }
    }

    USER_SCROLL_EVENTS.forEach((type) =>
      window.addEventListener(type, onUserScroll, { passive: true }),
    );
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scrollend', releaseProgrammaticScroll);
    // Sidebar highlight changes as the user scrolls. Watching the whole document treated those as layout
    // changes and pulled the page back to the section in the URL.
    observer.observe(page ?? document.body, {
      attributeFilter: ['aria-busy'],
      attributes: true,
      childList: true,
      subtree: true,
    });
    return stop;
  }, [request]);
}

const PERIOD_PARAM = 'period';
/** The period option that opens the calendar. */
const CUSTOM = 'custom';
// Links made before Compliance and Admin were split from Governance keep working.
const LEGACY_TABS: Record<string, AnalyticsTab> = {
  reports: AnalyticsTab.Compliance,
  governance: AnalyticsTab.Compliance,
};

/** What each tab says about its period, next to the period picker. */
const PERIOD_HINTS: Partial<Record<AnalyticsTab, string>> = {
  [AnalyticsTab.Compliance]: 'analytics.quality.main_branch_hint',
  [AnalyticsTab.Risk]: 'analytics.quality.main_branch_hint',
  [AnalyticsTab.Admin]: 'analytics.quality.main_branch_hint',
  [AnalyticsTab.Activity]: 'analytics.activity.compared_hint',
};

interface Props {
  organization?: Organization;
}

/** The tab a URL asks for, under its current or legacy name; the summary when it names none.
 * The projects page is part of the summary now, so an old projects URL opens the summary.
 */
function resolveTab(requested: string) {
  if (requested === AnalyticsTab.Projects) {
    return AnalyticsTab.Summary;
  }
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
  // A picked range of dates wins over the last days up to today: its length is the period, and it ends on its own day.
  const range = parseRange(searchParams.get(FROM_PARAM), searchParams.get(TO_PARAM));
  const period = range?.days ?? parsePeriod(searchParams.get(PERIOD_PARAM));
  const periodEnd = range?.end;
  // The project every tab and section is scoped to, also in the URL; every project when absent.
  const project = searchParams.get(PROJECT_PARAM) ?? undefined;
  // Display name for the PDF cover and headers; the picker keeps it in sync with the key in the URL.
  const [projectName, setProjectName] = React.useState<string>();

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
  // Highlight follows the page as it scrolls. Kept out of the URL: rewriting `section` on every
  // scroll tick re-rendered the tab and fought the user's scroll (up/down glitch).
  const [activeSection, setActiveSection] = React.useState(section);
  const navigate = (value: AnalyticsTab, target?: AnalyticsSection) => {
    setSearchParams(
      (params) => {
        setOrDelete(params, TAB_PARAM, tabParam(value));
        setOrDelete(params, SECTION_PARAM, target);
        // going to another tab or section starts again from every project
        params.delete(PROJECT_PARAM);
        return params;
      },
      { replace: true },
    );
    setActiveSection(target);
    setScrollRequest((count) => count + 1);
  };
  React.useEffect(() => {
    setActiveSection(section);
  }, [section, tab]);
  useScrollToSection(section, scrollRequest);
  // As the page scrolls, keep the side panel on the subsection under the sticky header.
  const pageSections = React.useMemo(() => TAB_SECTIONS[tab] ?? [], [tab]);
  useSectionScrollSpy(pageSections, setActiveSection);
  const changePeriod = (value: AnalyticsPeriod) =>
    setSearchParams(
      (params) => {
        params.set(PERIOD_PARAM, String(value));
        params.delete(FROM_PARAM);
        params.delete(TO_PARAM);
        return params;
      },
      { replace: true },
    );
  const changeRange = (value: CustomRange) =>
    setSearchParams(
      (params) => {
        params.delete(PERIOD_PARAM);
        params.set(FROM_PARAM, value.start);
        params.set(TO_PARAM, value.end);
        return params;
      },
      { replace: true },
    );
  const changeProject = (value: string | undefined) => setParam(PROJECT_PARAM, value);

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
          <ProjectScopeContext.Provider value={project}>
            <PeriodEndContext.Provider value={periodEnd}>
              <AnalyticsReport
                kind={report}
                onDone={closeReport}
                organization={organization.kee}
                organizationName={organization.name}
                period={period}
                project={project}
                projectName={project ? projectName : undefined}
                scan={scan}
                range={range}
              />
            </PeriodEndContext.Provider>
          </ProjectScopeContext.Provider>
        ) : (
          <div className="sw-flex sw-items-start sw-gap-6">
            <AnalyticsSidebar
              onDownload={setReport}
              onNavigate={navigate}
              section={activeSection}
              tab={tab}
            />
            <div
              aria-labelledby={getTabId(tab)}
              className="sw-flex-1 sw-min-w-0"
              id={getTabPanelId(tab)}
              role="region"
            >
              <ScopeBar
                onPeriodChange={changePeriod}
                onProjectChange={changeProject}
                onProjectName={setProjectName}
                onRangeChange={changeRange}
                organization={organization.kee}
                period={period}
                project={project}
                range={range}
                tab={tab}
              />
              <ProjectScopeContext.Provider value={project}>
                <PeriodEndContext.Provider value={periodEnd}>
                  {/* drawn again for another project or range, so every panel loads its data from scratch.
                      The project menu stays outside this key: a reload must not remount it and close the menu. */}
                  <TabContent
                    key={`${project ?? ''}|${periodEnd ?? ''}`}
                    onOpen={navigate}
                    onScanChange={setScan}
                    organization={organization.kee}
                    period={period}
                    scan={scan}
                    tab={tab}
                  />
                </PeriodEndContext.Provider>
              </ProjectScopeContext.Provider>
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

/** The page's scope: the project picker on every tab, and the period picker of a tab, with what it says about it. */
function ScopeBar({
  onPeriodChange,
  onProjectChange,
  onProjectName,
  onRangeChange,
  organization,
  period,
  project,
  range,
  tab,
}: Readonly<{
  onPeriodChange: (value: AnalyticsPeriod) => void;
  onProjectChange: (value: string | undefined) => void;
  onProjectName: (name: string | undefined) => void;
  onRangeChange: (value: CustomRange) => void;
  organization: string;
  period: number;
  project?: string;
  range?: CustomRange;
  tab: AnalyticsTab;
}>) {
  // Picking "Custom" shows the calendar; the page keeps its period until a whole range is picked.
  const [customOpen, setCustomOpen] = React.useState(range !== undefined);
  const custom = range !== undefined || customOpen;
  const hint = PERIOD_HINTS[tab];
  const theme = useTheme();
  const background = themeColor('backgroundPrimary')({ theme });
  const stickyTop = useStickyTop();
  return (
    // sticks below the header, level with the side panel, covering the content scrolling under it
    <div
      className="sw-flex sw-flex-col sw-gap-2 sw-mb-2 sw-pb-8 sw-sticky"
      id={PERIOD_BAR_ID}
      style={{
        backgroundColor: background,
        marginTop: -SECTION_GAP_PX,
        paddingTop: SECTION_GAP_PX,
        top: stickyTop - SECTION_GAP_PX,
        // above the chart dots (z-normal) scrolling under it, below popups and the header
        zIndex: 10,
      }}
    >
      <div className="sw-flex sw-flex-wrap sw-items-center sw-gap-4">
        <ProjectScopePicker
          onChange={onProjectChange}
          onProjectName={onProjectName}
          organization={organization}
          project={project}
        />
        {hasPeriod(tab) && (
          <>
            <ToggleButton<AnalyticsPeriod | typeof CUSTOM>
              label={translate('analytics.activity.period')}
              onChange={(value) => {
                if (value === CUSTOM) {
                  setCustomOpen(true);
                } else {
                  setCustomOpen(false);
                  onPeriodChange(value);
                }
              }}
              options={[
                ...ANALYTICS_PERIODS.map((days) => ({
                  label: translate('analytics.quality.period', String(days)),
                  value: days,
                })),
                { label: translate('analytics.period.custom'), value: CUSTOM },
              ]}
              value={custom ? CUSTOM : (period as AnalyticsPeriod)}
            />
            {custom && <PeriodRangePicker onChange={onRangeChange} range={range} />}
          </>
        )}
      </div>
      {/* Always under the filters, even when the side panel collapses and frees horizontal space */}
      {hasPeriod(tab) && hint && <Text isSubdued>{translate(hint)}</Text>}
    </div>
  );
}

/** What a tab shows: Summary, Compliance and Admin are wired here; every other tab renders on its own. */
function TabContent({
  onOpen,
  onScanChange,
  organization,
  period,
  scan,
  tab,
}: Readonly<{
  onOpen: (tab: AnalyticsTab, section?: AnalyticsSection) => void;
  onScanChange: (scan: ScanSelection) => void;
  organization: string;
  period: AnalyticsPeriod;
  scan: ScanSelection;
  tab: AnalyticsTab;
}>) {
  if (tab === AnalyticsTab.Summary) {
    return <ExecutiveBrief onOpen={onOpen} organization={organization} period={period} />;
  }
  if (tab === AnalyticsTab.Compliance) {
    return (
      <ComplianceReport
        onScanChange={onScanChange}
        organization={organization}
        period={period}
        scan={scan}
      />
    );
  }
  if (tab === AnalyticsTab.Admin) {
    return <AdministrationReport organization={organization} period={period} />;
  }
  return <>{tabContent(tab, organization, period, scan)}</>;
}

export default withOrganizationContext(AnalyticsApp);
