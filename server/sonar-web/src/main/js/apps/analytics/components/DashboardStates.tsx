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

import { keyframes } from '@emotion/react';
import styled from '@emotion/styled';
import { Button, IconRefresh, Text } from '@sonarsource/echoes-react';
import * as React from 'react';
import { FlagMessage } from '~design-system';
import { translate } from '../../../helpers/l10n';
import { useIsReport } from '../report';

/*
 * The loading and failure states every Analytics tab shares, so they look and behave the same everywhere.
 */

interface LoadErrorProps {
  /** What failed, e.g. "The summary could not be loaded." */
  message: string;
  onRetry: () => void;
  retrying?: boolean;
}

/** A failure the user can recover from on the spot, without reloading the page and losing the filters. */
export function LoadError({ message, onRetry, retrying = false }: Readonly<LoadErrorProps>) {
  // A PDF cannot be clicked: it only says what is missing.
  const isReport = useIsReport();
  return (
    <FlagMessage className="sw-mb-4" variant="error">
      <span className="sw-flex sw-items-center sw-justify-between sw-gap-4 sw-w-full">
        {message}
        {!isReport && (
          <Button isDisabled={retrying} onClick={onRetry} prefix={<IconRefresh />}>
            {translate('analytics.retry')}
          </Button>
        )}
      </span>
    </FlagMessage>
  );
}

/**
 * Wraps the placeholder layout of a tab while it loads, so the page does not jump when the data arrives. Screen
 * readers hear one busy "Loading" status instead of the placeholder shapes.
 */
export function DashboardSkeleton({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div aria-busy aria-label={translate('loading')} role="status">
      <div aria-hidden>{children}</div>
    </div>
  );
}

interface EmptyStateProps {
  description: string;
  icon: React.ReactNode;
  title: string;
}

/** Shown instead of empty charts when there is nothing to measure yet. */
export function DashboardEmpty({ description, icon, title }: Readonly<EmptyStateProps>) {
  return (
    <EmptyFrame>
      <span aria-hidden className="sw-text-[2rem] sw-flex">
        {icon}
      </span>
      <h2 className="sw-heading-md">{title}</h2>
      <Text isSubdued>{description}</Text>
    </EmptyFrame>
  );
}

const EmptyFrame = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 64px 24px;
  text-align: center;
  border: 1px dashed var(--echoes-color-border-weak);
  border-radius: 12px;
`;

/** Retries a load: bump the returned attempt in the load effect's dependencies. */
export function useRetry(): [number, () => void] {
  const [attempt, setAttempt] = React.useState(0);
  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  return [attempt, retry];
}

const pulse = keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
`;

/** One placeholder card. Give it the height of the card it stands for. */
export const SkeletonBlock = styled.div`
  border-radius: 12px;
  background-color: var(--echoes-color-background-disabled);
  animation: ${pulse} 1.6s ease-in-out infinite;

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;
