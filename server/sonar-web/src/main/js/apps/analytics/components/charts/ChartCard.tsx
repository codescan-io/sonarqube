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
import { IconClock, Text } from '@sonarsource/echoes-react';
import classNames from 'classnames';
import * as React from 'react';
import { Card } from '~design-system';
import { translate } from '../../../../helpers/l10n';

interface Props {
  action?: React.ReactNode;
  /** Whether it shows the current state, which the period picked does not change. */
  asOfToday?: boolean;
  children: React.ReactNode;
  className?: string;
  description?: string;
  loading?: boolean;
  title: string;
}

/**
 * Frame for one chart. While its data reloads the previous render stays in place, dimmed,
 * so the layout never jumps.
 */
export default function ChartCard(props: Readonly<Props>) {
  const { action, asOfToday, children, className, description, loading = false, title } = props;
  return (
    <Frame className={classNames('sw-flex sw-flex-col sw-gap-5 sw-min-w-0', className)}>
      {/* the action moves under the title when both do not fit side by side */}
      <div className="sw-flex sw-flex-wrap sw-items-start sw-justify-between sw-gap-4">
        <TitleBlock>
          <div className="sw-flex sw-flex-wrap sw-items-center sw-gap-x-3">
            <Title className="sw-heading-sm">{title}</Title>
            {asOfToday && (
              <AsOfToday title={translate('analytics.as_of_today.info')}>
                <IconClock />
                {translate('analytics.as_of_today')}
              </AsOfToday>
            )}
          </div>
          {description && (
            <Text as="p" className="sw-mt-3" isSubdued>
              {description}
            </Text>
          )}
        </TitleBlock>
        {action && <div className="sw-shrink-0 sw-max-w-full sw-overflow-x-auto">{action}</div>}
      </div>
      <div
        aria-busy={loading}
        className={classNames('sw-flex-1 sw-transition-opacity', { 'sw-opacity-50': loading })}
      >
        {children}
      </div>
    </Frame>
  );
}

/** A small neutral pill next to the title, set apart from the accent of the title bar. */
const AsOfToday = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  padding: 2px 8px;
  margin-bottom: 8px;
  border: 1px solid var(--echoes-color-border-weak);
  border-radius: 999px;
  color: var(--echoes-color-text-subdued);
  font: var(--echoes-typography-text-small-medium);
  white-space: nowrap;
`;

/** Takes the room the action leaves, but never less than this, or the action wraps under it. */
const TitleBlock = styled.div`
  flex: 1 1 0;
  min-width: 16rem;
`;

const Frame = styled(Card)`
  border-radius: 12px;
  box-shadow:
    0 1px 2px rgb(0 0 0 / 4%),
    0 4px 16px rgb(0 0 0 / 4%);
`;

/** The title, underlined with a short accent bar. */
const Title = styled.h3`
  position: relative;
  padding-bottom: 8px;

  &::after {
    content: '';
    position: absolute;
    left: 0;
    bottom: 0;
    width: 32px;
    height: 3px;
    border-radius: 2px;
    background-color: var(--echoes-color-background-accent-default);
  }
`;
