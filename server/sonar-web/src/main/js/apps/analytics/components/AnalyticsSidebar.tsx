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

import styled from '@emotion/styled';
import {
  ButtonIcon,
  ButtonSize,
  ButtonVariety,
  IconCheckCircle,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconGear,
  IconOverview,
  IconProject,
  IconRocket,
  IconSecurityFinding,
  TooltipSide,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import {
  SubnavigationGroup,
  SubnavigationItem,
  SubnavigationSubheading,
  getTabId,
} from '~design-system';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { get, save } from '../../../helpers/storage';
import { ReportGroup } from '../governance';
import { ANALYTICS_TABS, AnalyticsSection, AnalyticsTab } from '../report';
import { useStickyTop } from '../scroll';

/** Space kept below the side panel, so its last entry does not touch the bottom of the window. */
const SIDEBAR_BOTTOM_GAP_PX = 16;

/** Each user's choice, kept in the browser so the panel opens the way they left it. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'sonarqube.analytics.sidebar.collapsed';

const TAB_ICONS: Record<AnalyticsTab, typeof IconOverview> = {
  [AnalyticsTab.Summary]: IconOverview,
  [AnalyticsTab.Projects]: IconProject,
  [AnalyticsTab.Compliance]: IconCheckCircle,
  [AnalyticsTab.Risk]: IconSecurityFinding,
  [AnalyticsTab.Admin]: IconGear,
  [AnalyticsTab.Activity]: IconRocket,
};

interface NavItem {
  /** Label key under analytics.nav.item. */
  key: string;
  section?: AnalyticsSection;
  tab: AnalyticsTab;
}

interface NavGroup {
  icon: typeof IconOverview;
  items: NavItem[];
  key: 'dashboard' | ReportGroup;
  /** The ready-made PDF report for this audience. */
  report?: ReportGroup;
}

/** The pages, grouped by who reads them, as the ready-made reports are. */
const NAV_GROUPS: NavGroup[] = [
  {
    icon: IconOverview,
    items: [{ key: 'summary', tab: AnalyticsTab.Summary }],
    key: 'dashboard',
  },
  {
    icon: IconCheckCircle,
    items: [
      { key: 'policy', section: AnalyticsSection.Compliance, tab: AnalyticsTab.Compliance },
      { key: 'scan', section: AnalyticsSection.ScanComparison, tab: AnalyticsTab.Compliance },
      { key: 'exceptions', section: AnalyticsSection.Exceptions, tab: AnalyticsTab.Compliance },
    ],
    key: ReportGroup.Compliance,
    report: ReportGroup.Compliance,
  },
  {
    icon: IconSecurityFinding,
    items: [
      { key: 'findings', section: AnalyticsSection.Findings, tab: AnalyticsTab.Risk },
      { key: 'remediation', section: AnalyticsSection.Remediation, tab: AnalyticsTab.Risk },
    ],
    key: ReportGroup.Security,
    report: ReportGroup.Security,
  },
  {
    icon: IconGear,
    items: [
      { key: 'audit', section: AnalyticsSection.Audit, tab: AnalyticsTab.Admin },
      { key: 'rules', section: AnalyticsSection.CustomRules, tab: AnalyticsTab.Admin },
      { key: 'activity', tab: AnalyticsTab.Activity },
    ],
    key: ReportGroup.Admin,
    report: ReportGroup.Admin,
  },
];

const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

/** The first entry of each tab: it carries the id that labels the tab's panel. */
const TAB_ENTRIES = new Map(
  ANALYTICS_TABS.map((value) => [value, NAV_ITEMS.find((item) => item.tab === value)]),
);

interface Props {
  /** Creates the ready-made PDF report of an audience. */
  onDownload?: (group: ReportGroup) => void;
  onNavigate: (tab: AnalyticsTab, section?: AnalyticsSection) => void;
  section?: AnalyticsSection;
  tab: AnalyticsTab;
}

/**
 * The pages of Analytics in a side panel the user can minimize to icons, to give the dashboards room. Open, it groups
 * them by audience - compliance, security officers, administrators - and each entry opens its tab at its section.
 */
export default function AnalyticsSidebar({
  onDownload,
  onNavigate,
  section,
  tab,
}: Readonly<Props>) {
  const [collapsed, setCollapsed] = React.useState(
    () => get(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true',
  );

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    save(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? 'true' : undefined);
  };

  const toggleLabel = translate(
    collapsed ? 'analytics.sidebar.expand' : 'analytics.sidebar.collapse',
  );

  const current = currentEntry(tab, section);
  useClearStaleSidebarFocus(current);
  const stickyTop = useStickyTop();

  // sits inside the panel: atop the icons when minimized, beside the first heading when open
  const toggleButton = (
    <ButtonIcon
      Icon={collapsed ? IconChevronRight : IconChevronLeft}
      ariaLabel={toggleLabel}
      onClick={toggle}
      size={collapsed ? ButtonSize.Large : undefined}
      tooltipContent={toggleLabel}
      variety={ButtonVariety.DefaultGhost}
    />
  );

  return (
    <div
      className={`sw-shrink-0 sw-sticky ${collapsed ? '' : 'sw-w-abs-250'}`}
      data-collapsed={collapsed}
      // no taller than the window below the header, scrolling on its own when its entries do not fit
      style={{
        maxHeight: `calc(100vh - ${stickyTop + SIDEBAR_BOTTOM_GAP_PX}px)`,
        overflowY: 'auto',
        // scrolling the panel to its end does not carry on into the page behind it
        overscrollBehavior: 'contain',
        top: stickyTop,
      }}
    >
      {collapsed ? (
        <SubnavigationGroup className="sw-box-border sw-items-center sw-p-2">
          <BoldIcons className="sw-pb-2">{toggleButton}</BoldIcons>
          <BoldIcons className="sw-pt-2">
            <CollapsedNav onNavigate={onNavigate} tab={tab} />
          </BoldIcons>
        </SubnavigationGroup>
      ) : (
        <SubnavigationGroup
          aria-label={translate('analytics.page')}
          as="nav"
          className="sw-box-border"
        >
          {NAV_GROUPS.map((group, index) => (
            <NavGroupSection
              action={index === 0 ? toggleButton : undefined}
              current={current}
              group={group}
              key={group.key}
              onDownload={onDownload}
              onNavigate={onNavigate}
            />
          ))}
        </SubnavigationGroup>
      )}
    </div>
  );
}

/** The entry for a section when one is open, else the first entry of the tab, so exactly one is current. */
function currentEntry(tab: AnalyticsTab, section: AnalyticsSection | undefined) {
  return (
    NAV_ITEMS.find(
      (item) => item.tab === tab && section !== undefined && item.section === section,
    ) ?? TAB_ENTRIES.get(tab)
  );
}

/** Drops click-focus on a previous sidebar entry once scroll has moved the current section elsewhere. */
function useClearStaleSidebarFocus(current: NavItem | undefined) {
  React.useEffect(() => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) {
      return;
    }
    if (focused.getAttribute('data-testid') !== 'js-subnavigation-item') {
      return;
    }
    // the current entry may keep focus; any other sidebar item should not look selected
    if (current === undefined || focused.getAttribute('aria-current') !== 'true') {
      focused.blur();
    }
  }, [current]);
}

/** Tabs shown in the side panel. Projects lives on the summary, and stays a tab only for the full PDF. */
const SIDEBAR_TABS = ANALYTICS_TABS.filter((value) => value !== AnalyticsTab.Projects);

/** The minimized panel: one icon button per tab. */
function CollapsedNav({
  onNavigate,
  tab,
}: Readonly<{ onNavigate: Props['onNavigate']; tab: AnalyticsTab }>) {
  return (
    <nav aria-label={translate('analytics.page')} className="sw-flex sw-flex-col sw-gap-2">
      {SIDEBAR_TABS.map((value) => {
        const label = translate('analytics.tab', value);
        const isCurrent = value === tab;
        return (
          <NavIcon data-current={isCurrent} key={value}>
            <ButtonIcon
              Icon={TAB_ICONS[value]}
              // the button cannot carry aria-current, so its name says which tab is shown
              ariaLabel={
                isCurrent ? translateWithParameters('analytics.nav.current_tab', label) : label
              }
              id={getTabId(value)}
              onClick={() => onNavigate(value)}
              size={ButtonSize.Large}
              tooltipContent={label}
              tooltipOptions={{ side: TooltipSide.Right }}
              variety={ButtonVariety.DefaultGhost}
            />
          </NavIcon>
        );
      })}
    </nav>
  );
}

/**
 * One audience of the open panel: its heading, the button that downloads its report, any other action for the heading,
 * and its entries.
 */
function NavGroupSection({
  action,
  current,
  group,
  onDownload,
  onNavigate,
}: Readonly<{
  action?: React.ReactNode;
  current?: NavItem;
  group: NavGroup;
  onDownload: Props['onDownload'];
  onNavigate: Props['onNavigate'];
}>) {
  const GroupIcon = group.icon;
  const groupLabel = translate('analytics.nav.group', group.key);
  return (
    <div aria-label={groupLabel} role="group">
      <SubnavigationSubheading className="sw-items-center sw-justify-between sw-gap-2">
        <span className="sw-flex sw-items-center sw-gap-2 sw-typo-semibold">
          <GroupIcon />
          {groupLabel}
        </span>
        <span className="sw-flex sw-items-center sw-gap-1">
          {group.report && onDownload && (
            <ButtonIcon
              Icon={IconDownload}
              ariaLabel={translateWithParameters('analytics.nav.download', groupLabel)}
              onClick={() => onDownload(group.report as ReportGroup)}
              tooltipContent={translateWithParameters('analytics.nav.download', groupLabel)}
              tooltipOptions={{ side: TooltipSide.Right }}
              variety={ButtonVariety.DefaultGhost}
            />
          )}
          {action}
        </span>
      </SubnavigationSubheading>
      {group.items.map((item) => {
        const active = item === current;
        return (
          <SubnavigationItem
            active={active}
            ariaCurrent={active}
            id={TAB_ENTRIES.get(item.tab) === item ? getTabId(item.tab) : undefined}
            key={item.key}
            onClick={() => onNavigate(item.tab, item.section)}
          >
            <span className="sw-pl-6">{translate('analytics.nav.item', item.key)}</span>
          </SubnavigationItem>
        );
      })}
    </div>
  );
}

/** The minimized panel's icons, larger and heavier than in a button of their own, so each tab reads at a glance. */
const BoldIcons = styled.div`
  & button span {
    font-size: 28px;
    width: 28px;
    height: 28px;
    font-variation-settings: 'wght' 600;
  }
`;

/** A tab of the minimized panel: the shown one tinted with the accent, as the open panel marks its entry. */
const NavIcon = styled.span`
  display: flex;

  &[data-current='true'] button {
    background-color: var(--echoes-color-background-accent-weak-default);
    color: var(--echoes-color-icon-accent);
  }

  &[data-current='true'] button:hover {
    background-color: var(--echoes-color-background-accent-weak-hover);
  }
`;
