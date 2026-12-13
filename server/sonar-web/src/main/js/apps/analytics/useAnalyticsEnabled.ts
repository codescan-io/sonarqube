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

import { useGetValuesQuery } from '../../queries/settings';
import { GlobalSettingKeys } from '../../types/settings';

// Module-level so the react-query key is a stable reference across renders.
const KEYS = [GlobalSettingKeys.CodescanAnalyticsEnabled];

/**
 * Analytics sits behind an instance-wide feature flag that only a Super Admin can turn on, from the global settings.
 * It is off unless the value is exactly 'true', and treated as off while the value loads, so the tab never flashes in.
 * Read from the settings API rather than appState, so that a flag toggled elsewhere follows on window focus, with no reload.
 */
export default function useAnalyticsEnabled(): { enabled: boolean; loading: boolean } {
  const { data, isLoading } = useGetValuesQuery(KEYS);
  const enabled =
    data?.find((setting) => setting?.key === GlobalSettingKeys.CodescanAnalyticsEnabled)?.value ===
    'true';
  return { enabled, loading: isLoading };
}
