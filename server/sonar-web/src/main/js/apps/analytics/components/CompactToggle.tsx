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

/**
 * A toggle inside a card or under a table, a size smaller than the period bar's: lower, with small text and less
 * padding, so it sits next to a card title without crowding it.
 */
const CompactToggle = styled.div`
  display: inline-flex;

  & > div {
    height: 28px;
  }

  & button {
    min-height: 0;
    padding: 0 10px;
    font: var(--echoes-typography-text-small-medium);
  }

  & button[aria-checked='true'] {
    font: var(--echoes-typography-text-small-semi-bold);
  }
`;

export default CompactToggle;
