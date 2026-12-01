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

import { throwGlobalError } from '~sonar-aligned/helpers/error';
import { getJSON } from '~sonar-aligned/helpers/request';
import { post, postJSON } from '../helpers/request';
import { Paging } from '../types/types';
import { NewUserToken, OrganizationUserToken, UserToken } from '../types/token';

/** List tokens for given user login */
export function getTokens(login: string): Promise<UserToken[]> {
  return getJSON('/api/user_tokens/search', { login }).then((r) => r.userTokens, throwGlobalError);
}

export function generateToken(data: {
  expirationDate?: string;
  login?: string;
  name: string;
  projectKey?: string;
  type?: string;
}): Promise<NewUserToken> {
  return postJSON('/api/user_tokens/generate', data).catch(throwGlobalError);
}

export function revokeToken(data: { login?: string; name: string }) {
  return post('/api/user_tokens/revoke', data).catch(throwGlobalError);
}

/**
 * Tokens of the members of one organization. Requires org admin (or super admin) permission;
 * the backend scopes everything by the organization key.
 */
export function searchOrganizationTokens(data: {
  createdAfter?: string;
  createdBefore?: string;
  organization: string;
  p?: number;
  ps?: number;
  q?: string;
}): Promise<{ paging: Paging; userTokens: OrganizationUserToken[] }> {
  return getJSON('/api/user_tokens/search_organization', data).catch(throwGlobalError);
}

export function revokeOrganizationToken(data: { login: string; name: string; organization: string }) {
  return post('/api/user_tokens/revoke_organization', data).catch(throwGlobalError);
}
