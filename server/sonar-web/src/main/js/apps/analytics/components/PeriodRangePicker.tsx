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

import { Text } from '@sonarsource/echoes-react';
import { addDays, min, parseISO, startOfDay, subDays } from 'date-fns';
import * as React from 'react';
import { DateRangePicker, PopupZLevel } from '~design-system';
import { translate, translateWithParameters } from '../../../helpers/l10n';
import { CustomRange, MAX_CUSTOM_DAYS, formatDay, parseRange } from '../period';

interface Props {
  onChange: (range: CustomRange) => void;
  /** The range the page shows, if one was picked. */
  range?: CustomRange;
}

interface Draft {
  from?: Date;
  to?: Date;
}

function draftOf(range?: CustomRange): Draft {
  return range ? { from: parseISO(range.start), to: parseISO(range.end) } : {};
}

/**
 * Picks the days every tab shows: any range up to {@link MAX_CUSTOM_DAYS} days long, today at the latest. A range is
 * applied once both its days are picked; until then the page keeps the period it shows.
 */
export default function PeriodRangePicker({ onChange, range }: Readonly<Props>) {
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(range));
  const today = startOfDay(new Date());

  // Once one end is picked, the calendar only offers days within the longest range of it.
  const span = MAX_CUSTOM_DAYS - 1;
  const maxDate = draft.from ? min([addDays(draft.from, span), today]) : today;
  const minDate = draft.to ? subDays(draft.to, span) : undefined;

  const change = (next: Draft) => {
    setDraft(next);
    if (next.from && next.to) {
      const picked = parseRange(formatDay(next.from), formatDay(next.to));
      if (picked) {
        onChange(picked);
      }
    }
  };

  return (
    <span className="sw-flex sw-items-center sw-gap-3">
      <DateRangePicker
        endClearButtonLabel={translate('clear.end')}
        fromLabel={translate('start_date')}
        inputSize="small"
        maxDate={maxDate}
        minDate={minDate}
        onChange={change}
        separatorText={translate('to_')}
        startClearButtonLabel={translate('clear.start')}
        toLabel={translate('end_date')}
        value={draft}
        zLevel={PopupZLevel.Global}
      />
      <Text isSubdued>
        {translateWithParameters('analytics.period.custom.limit', MAX_CUSTOM_DAYS)}
      </Text>
    </span>
  );
}
