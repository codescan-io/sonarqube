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
  IconCheckCircle,
  IconClock,
  IconError,
  IconRefresh,
  IconWarning,
} from '@sonarsource/echoes-react';
import * as React from 'react';
import { TaskStatuses } from '../../../../types/tasks';
import { STATUS_COLORS } from './colors';

/**
 * How a background task status shows, wherever analytics shows one: the status colour of its bar, and an icon in that
 * same colour, so the icon and the bar next to it never disagree.
 */
export const TASK_STATUS_STYLES: Record<TaskStatuses, { Icon: React.ElementType; color: string }> =
  {
    [TaskStatuses.Success]: { color: STATUS_COLORS.success, Icon: IconCheckCircle },
    [TaskStatuses.Failed]: { color: STATUS_COLORS.danger, Icon: IconError },
    [TaskStatuses.Canceled]: { color: STATUS_COLORS.warning, Icon: IconWarning },
    [TaskStatuses.InProgress]: { color: STATUS_COLORS.info, Icon: IconRefresh },
    [TaskStatuses.Pending]: { color: STATUS_COLORS.neutral, Icon: IconClock },
  };

/** A task status's icon, in its status colour. */
export function TaskStatusIcon({ status }: Readonly<{ status: TaskStatuses }>) {
  const { color, Icon } = TASK_STATUS_STYLES[status];
  return (
    <span aria-hidden className="sw-inline-flex" style={{ color }}>
      <Icon />
    </span>
  );
}
