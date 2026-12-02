'use client';

import { Box, Button, Field, Heading, Input, Stack, Text } from '@chakra-ui/react';
import { zodResolver } from '@hookform/resolvers/zod';
import { DEMO_ACCOUNT, type LoginInput, loginSchema } from '@vinyl-order/shared';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import DemoAccount from '@/components/auth/demo-account';
import { HttpError } from '@/lib/core/http';
import { useLogin } from '@/services/queries/auth/useLogin';
export default function LoginPage() {
  const router = useRouter();
  const loginMutation = useLogin();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const signIn = (values: LoginInput) =>
    loginMutation.mutate(values, {
      onSuccess: () => router.push('/'),
    });

  const onSubmit = handleSubmit(signIn);

  const errorMessage = (() => {
    if (loginMutation.error instanceof HttpError && loginMutation.error.status === 401) {
      return 'Invalid email or password.';
    }
    if (loginMutation.error) {
      return 'Something went wrong. Please try again.';
    }
    return null;
  })();

  return (
    <Box
      maxW="sm"
      mx="auto"
      my={{ base: '10', md: '20' }}
      p={{ base: '6', md: '8' }}
      bg="bg.panel"
      borderWidth={{ base: '0', sm: '1px' }}
      borderColor="border.muted"
      borderRadius="card"
      boxShadow={{ base: 'none', sm: 'card' }}
    >
      <Heading size={{ base: 'md', md: 'lg' }} letterSpacing="display" mb="6">
        Sign in
      </Heading>

      <DemoAccount pending={loginMutation.isPending} onUse={() => signIn(DEMO_ACCOUNT)} />

      <form onSubmit={onSubmit}>
        <Stack gap="4">
          <Field.Root invalid={Boolean(errors.email)}>
            <Field.Label>Email</Field.Label>
            <Input type="email" autoComplete="email" {...register('email')} />
            <Field.ErrorText>{errors.email?.message}</Field.ErrorText>
          </Field.Root>

          <Field.Root invalid={Boolean(errors.password)}>
            <Field.Label>Password</Field.Label>
            <Input type="password" autoComplete="current-password" {...register('password')} />
            <Field.ErrorText>{errors.password?.message}</Field.ErrorText>
          </Field.Root>

          {errorMessage ? <Text color="red.500">{errorMessage}</Text> : null}

          <Button type="submit" loading={loginMutation.isPending}>
            Sign in
          </Button>

          <Button asChild variant="ghost">
            <NextLink href="/register">Create an account</NextLink>
          </Button>
        </Stack>
      </form>
    </Box>
  );
}
