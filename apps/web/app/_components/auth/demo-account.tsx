import { Button, Stack, Text } from '@chakra-ui/react';

/**
 * The shared demo account, on the sign-in page (tracker.md §12.4): one
 * press signs in with it, so a visitor sees the pages behind sign-in
 * without registering. Its email and password aren't shown: the button is
 * all a visitor needs.
 *
 * @param pending - a sign-in is on its way
 * @param onUse - sign in as the demo account
 */
export default function DemoAccount({ pending, onUse }: { pending: boolean; onUse: () => void }) {
  return (
    <Stack
      gap="3"
      p="4"
      mb="6"
      borderRadius="card"
      borderWidth="1px"
      borderColor="border.muted"
      bg="bg.subtle"
    >
      <Text fontWeight="semibold">Just looking? Use the demo account</Text>
      <Text fontSize="sm" color="fg.muted">
        Shared with other visitors, so you may see their changes. Payments are simulated — no real
        money.
      </Text>
      <Button variant="outline" loading={pending} onClick={onUse}>
        Use demo account
      </Button>
    </Stack>
  );
}
