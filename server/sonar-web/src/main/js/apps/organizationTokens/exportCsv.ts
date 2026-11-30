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
import { translate } from '../../helpers/l10n';
import { OrganizationUserToken } from '../../types/token';

const HEADERS = [
  'User',
  'Login',
  'Token name',
  'Type',
  'Project',
  'Last use',
  'Created',
  'Expiration',
  'Expired',
];

/**
 * Quotes a CSV cell and neutralises spreadsheet formula injection: values starting with
 * = + - @ (or tab/CR) are prefixed with a single quote so Excel/Sheets treat them as text.
 */
export function toCsvCell(value: string | undefined | null): string {
  let text = value ?? '';
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export function tokensToCsv(tokens: OrganizationUserToken[]): string {
  const rows = tokens.map((token) =>
    [
      token.userName ?? '',
      token.login,
      token.name,
      translate('users.tokens', token.type, 'short'),
      token.project?.name ?? '',
      token.lastConnectionDate ?? '',
      token.createdAt,
      token.expirationDate ?? 'Never',
      token.isExpired ? 'Yes' : 'No',
    ]
      .map(toCsvCell)
      .join(','),
  );
  return [HEADERS.map(toCsvCell).join(','), ...rows].join('\r\n');
}

export function downloadTokensCsv(tokens: OrganizationUserToken[], fileName: string) {
  // BOM so Excel opens UTF-8 names correctly.
  const blob = new Blob(['﻿', tokensToCsv(tokens)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
