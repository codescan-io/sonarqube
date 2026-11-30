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

import { DropdownMenu } from '@sonarsource/echoes-react';
import { NavBarTabLink } from '~design-system';
import * as React from 'react';
import { AppStateContext } from '../../../app/components/app-state/AppStateContext';
import { useCurrentUser } from '../../../app/components/current-user/CurrentUserContext';
import { translate } from '../../../helpers/l10n';
import { isDeploymentForAmazon } from '../../../helpers/urls';
import { GlobalSettingKeys } from '../../../types/settings';
import { useGetValuesQuery } from '../../../queries/settings';
import { Organization, OrganizationBillingDetails } from '../../../types/types';
import { useAiCreditsContext } from '../../../app/components/ai-credits/AiCreditsContext';

const SALESFORCE_CONNECTION_PAGE_KEY = 'developer/salesforce_connection';
const RESOLUTION_TRANSFER_PAGE_KEY = 'developer/resolution_transfer';
const SLACK_PAGE_KEY = 'developer/slack';
const IP_ALLOWLIST_PAGE_KEY = 'developer/ip_allowlist';

// Module-level so the react-query key is a stable reference across renders.
const FEATURE_FLAG_SETTING_KEYS = [
  GlobalSettingKeys.CodescanResolutionTransferEnabled,
  GlobalSettingKeys.CodescanIpAllowlistEnabled,
  GlobalSettingKeys.CodescanSlackEnabled,
];

interface Props {
  billing?: OrganizationBillingDetails;
  location: { pathname: string };
  organization: Organization;
}

const ADMIN_PATHS = [
  'edit',
  'groups',
  'permissions',
  'permission_templates',
  'projects_management',
  'webhooks',
  'tokens',
];

export const BILLING_PAGE_KEY = 'billing/billing';

export default function OrganizationNavigationAdministration({ billing, location, organization }: Props) {
  const { creditsData, isLoading } = useAiCreditsContext();

  const { adminPages = [] } = organization;
  const appState = React.useContext(AppStateContext);
  const { currentUser } = useCurrentUser();


  // Resolution Transfer and IP Allowlist feature flags, read from the settings API rather than from appState:
  // appState is a bootstrap snapshot that never changes for the life of the tab, so it would not follow a flag
  // toggled elsewhere until the page is reloaded. Every save on the global settings page invalidates
  // ['settings', 'values'] (useSaveValueMutation) and react-query refetches on window focus, so the entries
  // hide/show with no reload. Fail closed (hidden) until the values are in.
  const { data: featureFlagSettings } = useGetValuesQuery(FEATURE_FLAG_SETTING_KEYS);
  const isFeatureOn = (key: GlobalSettingKeys) =>
    featureFlagSettings?.find((setting) => setting?.key === key)?.value === 'true';
  const resolutionTransferEnabled = isFeatureOn(GlobalSettingKeys.CodescanResolutionTransferEnabled);
  const ipAllowlistEnabled = isFeatureOn(GlobalSettingKeys.CodescanIpAllowlistEnabled);
  // With Slack off there is no way into the Slack page from the UI at all.
  const slackEnabled = isFeatureOn(GlobalSettingKeys.CodescanSlackEnabled);


  const canSeeAdministration =
    currentUser.isLoggedIn &&
    ((appState.canAdmin) || (!appState.canAdmin && appState.canCustomerAdmin));

  const { whiteLabel } = appState;
  const subscriptionId = billing?.subscriptionId;
  const hasPaidSubscription =
    subscriptionId !== undefined && subscriptionId !== null && subscriptionId !== '';

  // Salesforce is not available to trial organizations.
  const isTrialOrganization = organization.isTrial === true;

  const adminPathsWithExtensions = adminPages.map((e) => `extension/${e.key}`).concat(ADMIN_PATHS);
  const adminActive = adminPathsWithExtensions.some((path) =>
    location.pathname.endsWith(`organizations/${organization.kee}/${path}`),
  );

  return (
    <DropdownMenu.Root
      id="organization-nav"
      items={
        <>
          <DropdownMenu.ItemLink isMatchingFullPath to={`/organizations/${organization.kee}/edit`}>
            {translate('organization.settings')}
          </DropdownMenu.ItemLink>

          {adminPages
            .filter((e) => organization.inviteUsersEnabled || e.key !== 'developer/invite_users')
            .filter(
              (e) =>
                e.key !== 'billing/ai_billing' ||
                (!isLoading && creditsData && creditsData.allocatedCredits > 0),
            )
            .filter(
                (e) =>
                isDeploymentForAmazon(whiteLabel) || hasPaidSubscription || canSeeAdministration || e.key !== BILLING_PAGE_KEY
            )
            .filter((e) => !isTrialOrganization || e.key !== SALESFORCE_CONNECTION_PAGE_KEY)
            .filter((e) => resolutionTransferEnabled || e.key !== RESOLUTION_TRANSFER_PAGE_KEY)
            .filter((e) => slackEnabled || e.key !== SLACK_PAGE_KEY)
            .filter((e) => ipAllowlistEnabled || e.key !== IP_ALLOWLIST_PAGE_KEY)
            .map((extension) => (
            <DropdownMenu.ItemLink
              isMatchingFullPath
              to={`/organizations/${organization.kee}/extension/${extension.key}`}
              key={extension.key}
            >
              {extension.name}
            </DropdownMenu.ItemLink>
          ))}

          <DropdownMenu.ItemLink
            isMatchingFullPath
            to={`/organizations/${organization.kee}/groups`}
          >
            {translate('user_groups.page')}
          </DropdownMenu.ItemLink>

          <DropdownMenu.ItemLink
            isMatchingFullPath
            to={`/organizations/${organization.kee}/permissions`}
          >
            {translate('permissions.page')}
          </DropdownMenu.ItemLink>

          <DropdownMenu.ItemLink
            isMatchingFullPath
            to={`/organizations/${organization.kee}/permission_templates`}
          >
            {translate('permission_templates')}
          </DropdownMenu.ItemLink>

          <DropdownMenu.ItemLink
            isMatchingFullPath
            to={`/organizations/${organization.kee}/projects_management`}
          >
            {translate('projects_management')}
          </DropdownMenu.ItemLink>

          <DropdownMenu.ItemLink
            isMatchingFullPath
            to={`/organizations/${organization.kee}/webhooks`}
          >
            {translate('webhooks.page')}
          </DropdownMenu.ItemLink>

          <DropdownMenu.ItemLink
            isMatchingFullPath
            to={`/organizations/${organization.kee}/tokens`}
          >
            {translate('organization.tokens.page')}
          </DropdownMenu.ItemLink>
        </>
      }
    >
      <NavBarTabLink
        active={adminActive}
        text={translate('layout.settings')}
        withChevron
        to={{}}
        preventDefault
      />
    </DropdownMenu.Root>
  );
}
