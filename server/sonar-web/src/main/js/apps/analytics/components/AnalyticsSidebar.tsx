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
  ButtonIcon,
  ButtonVariety,
  IconCheckCircle,
  IconChevronLeft,
  IconChevronRight,
  IconOverview,
  IconProject,
  IconRocket,
  IconSecurityFinding,
  TooltipSide,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { SubnavigationGroup, SubnavigationItem, getTabId } from '~design-system';
import { translate } from '../../../helpers/l10n';
import { get, save } from '../../../helpers/storage';
import { ANALYTICS_TABS, AnalyticsTab } from '../report';

/** Each user's choice, kept in the browser so the panel opens the way they left it. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'sonarqube.analytics.sidebar.collapsed';

const TAB_ICONS: Record<AnalyticsTab, typeof IconOverview> = {
  [AnalyticsTab.Summary]: IconOverview,
  [AnalyticsTab.Projects]: IconProject,
  [AnalyticsTab.Risk]: IconSecurityFinding,
  [AnalyticsTab.Governance]: IconCheckCircle,
  [AnalyticsTab.Activity]: IconRocket,
};

interface Props {
  onChange: (tab: AnalyticsTab) => void;
  tab: AnalyticsTab;
}

/**
 * The sections of the Analytics page, in a side panel the user can minimize to icons, to give the dashboards room.
 */
export default function AnalyticsSidebar({ onChange, tab }: Readonly<Props>) {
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

  return (
    <div
      className={`sw-shrink-0 sw-sticky sw-top-4 ${collapsed ? '' : 'sw-w-abs-250'}`}
      data-collapsed={collapsed}
    >
      <div className={`sw-flex sw-mb-2 ${collapsed ? 'sw-justify-center' : 'sw-justify-end'}`}>
        <ButtonIcon
          Icon={collapsed ? IconChevronRight : IconChevronLeft}
          ariaLabel={toggleLabel}
          onClick={toggle}
          tooltipContent={toggleLabel}
          variety={ButtonVariety.DefaultGhost}
        />
      </div>

      {collapsed ? (
        <nav aria-label={translate('analytics.page')} className="sw-flex sw-flex-col sw-gap-2">
          {ANALYTICS_TABS.map((value) => {
            const label = translate('analytics.tab', value);
            return (
              <ButtonIcon
                Icon={TAB_ICONS[value]}
                ariaLabel={label}
                id={getTabId(value)}
                key={value}
                onClick={() => onChange(value)}
                tooltipContent={label}
                tooltipOptions={{ side: TooltipSide.Right }}
                variety={value === tab ? ButtonVariety.Primary : ButtonVariety.DefaultGhost}
              />
            );
          })}
        </nav>
      ) : (
        <SubnavigationGroup
          aria-label={translate('analytics.page')}
          as="nav"
          className="sw-box-border"
        >
          {ANALYTICS_TABS.map((value) => {
            const Icon = TAB_ICONS[value];
            return (
              <SubnavigationItem
                active={value === tab}
                ariaCurrent={value === tab}
                id={getTabId(value)}
                key={value}
                onClick={() => onChange(value)}
              >
                <span className="sw-flex sw-items-center sw-gap-2">
                  <Icon />
                  {translate('analytics.tab', value)}
                </span>
              </SubnavigationItem>
            );
          })}
        </SubnavigationGroup>
      )}
    </div>
  );
}
