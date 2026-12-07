'use client';

import {
  Button,
  Checkbox,
  HStack,
  Input,
  InputGroup,
  Portal,
  Select,
  Stack,
  Tag,
  createListCollection,
} from '@chakra-ui/react';
import { useRef } from 'react';

import { CloseIcon, SearchIcon } from '@/components/ui/icons';
import {
  AVAILABILITY_BADGE,
  CATALOG_AVAILABILITIES,
  CATALOG_SHOPS,
  type CatalogSearchState,
} from '@/lib/utils/catalog-search';
import { SUPPLIER_LABEL } from '@/lib/utils/supplier-order';

/** "All shops", then each shop with a catalog; "" stands for all. */
const SHOP_CHOICES = createListCollection({
  items: [
    { value: '', label: 'All shops' },
    ...CATALOG_SHOPS.map((shop) => {
      return { value: shop, label: SUPPLIER_LABEL[shop] };
    }),
  ],
});

/** "Any availability", then each search filters by; "" stands for any. */
const AVAILABILITY_CHOICES = createListCollection({
  items: [
    { value: '', label: 'Any availability' },
    ...CATALOG_AVAILABILITIES.map((availability) => {
      return { value: availability, label: AVAILABILITY_BADGE[availability].label };
    }),
  ],
});

/**
 * One filter's dropdown: the page's own, placed under its trigger, not the
 * browser's — a native select's list is drawn by the browser, which put it
 * away from the field in a docked or zoomed window.
 */
const FilterSelect = ({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: typeof SHOP_CHOICES;
  value: string;
  onChange: (value: string | undefined) => void;
}) => (
  <Select.Root
    collection={choices}
    size="sm"
    width="auto"
    value={[value]}
    onValueChange={({ value: [next] }) => onChange(next)}
    positioning={{ sameWidth: false, placement: 'bottom-start' }}
  >
    <Select.HiddenSelect aria-label={label} />
    <Select.Control>
      <Select.Trigger minW="32">
        <Select.ValueText />
      </Select.Trigger>
      <Select.IndicatorGroup>
        <Select.Indicator />
      </Select.IndicatorGroup>
    </Select.Control>
    <Portal>
      <Select.Positioner>
        <Select.Content>
          {choices.items.map((choice) => (
            <Select.Item key={choice.value} item={choice}>
              <Select.ItemText>{choice.label}</Select.ItemText>
              <Select.ItemIndicator />
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Positioner>
    </Portal>
  </Select.Root>
);

/** The artist the search is filtered by, removed with its ×. */
const ArtistChip = ({ artist, onRemove }: { artist: string; onRemove: () => void }) => (
  <Tag.Root size="lg" colorPalette="brand" borderRadius="full">
    <Tag.Label>Artist: {artist}</Tag.Label>
    <Tag.EndElement>
      <Tag.CloseTrigger aria-label={`Show every artist, not only ${artist}`} onClick={onRemove} />
    </Tag.EndElement>
  </Tag.Root>
);

/**
 * The search box, the shop to search, the availability, whether used
 * records and other goods (CDs, books) count — new vinyl only unless asked
 * (tracker.md §7.2) — and the artist, when a page's artist link named one
 * (§7.3): the words then search among their albums.
 *
 * @param words - the box's text, as typed
 * @param onWordsChange - called on each keystroke, and with "" when cleared
 * @param search - the search as the URL holds it, for the filters
 * @param onChange - called with the search when a filter changes
 */
export default function SearchControls({
  words,
  onWordsChange,
  search,
  onChange,
}: {
  words: string;
  onWordsChange: (words: string) => void;
  search: CatalogSearchState;
  onChange: (search: CatalogSearchState) => void;
}) {
  // Cleared by the button, the box keeps the focus for the next words.
  const input = useRef<HTMLInputElement>(null);

  return (
    <Stack gap="3" mb="6">
      <InputGroup
        startElement={<SearchIcon />}
        endElement={
          words ? (
            <Button
              variant="ghost"
              size="xs"
              borderRadius="full"
              aria-label="Clear the search"
              onClick={() => {
                onWordsChange('');
                input.current?.focus();
              }}
            >
              <CloseIcon />
            </Button>
          ) : null
        }
      >
        <Input
          ref={input}
          value={words}
          onChange={(event) => onWordsChange(event.target.value)}
          placeholder={
            search.artist
              ? `A title among ${search.artist}’s albums…`
              : 'Artist or title, in any language the shops write it…'
          }
          size="lg"
          borderRadius="full"
          autoFocus
        />
      </InputGroup>
      <HStack gap="5" wrap="wrap">
        {search.artist ? (
          <ArtistChip
            artist={search.artist}
            onRemove={() => onChange({ ...search, artist: undefined })}
          />
        ) : null}
        <FilterSelect
          label="Shop"
          choices={SHOP_CHOICES}
          value={search.supplier ?? ''}
          onChange={(next) =>
            onChange({ ...search, supplier: CATALOG_SHOPS.find((shop) => shop === next) })
          }
        />
        <FilterSelect
          label="Availability"
          choices={AVAILABILITY_CHOICES}
          value={search.availability ?? ''}
          onChange={(next) =>
            onChange({
              ...search,
              availability: CATALOG_AVAILABILITIES.find((choice) => choice === next),
            })
          }
        />
        <Checkbox.Root
          size="sm"
          checked={search.used}
          onCheckedChange={(details) => onChange({ ...search, used: details.checked === true })}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>Used records</Checkbox.Label>
        </Checkbox.Root>
        <Checkbox.Root
          size="sm"
          checked={search.nonVinyl}
          onCheckedChange={(details) => onChange({ ...search, nonVinyl: details.checked === true })}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>CDs and other goods</Checkbox.Label>
        </Checkbox.Root>
      </HStack>
    </Stack>
  );
}
