import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NotificationsProvider } from '../../shared/Components/Notifications';
import { DeveloperOptions } from '../../src/developer/DeveloperOptions';
import { developerChanged, isLocalHost, simulationEnabled, simulationKey } from '../../src/developer/local';

afterEach(() => { cleanup(); sessionStorage.clear(); });

test('developer tools recognize only exact loopback hosts', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) expect(isLocalHost(host)).toBe(true);
  for (const host of ['cuberplus.com', 'localhost.example.com', 'notlocalhost', '192.168.1.1', '127.0.0.1.example.com']) expect(isLocalHost(host)).toBe(false);
});

test('developer help does not toggle the simulated cube setting', async () => {
  render(<DeveloperOptions />);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  const help = screen.getByRole('button', { name: /Show Try simulated cube in Timer cube setup/ });
  fireEvent.click(help);
  expect(await screen.findByRole('tooltip')).toBeDefined();
  expect((screen.getByRole('checkbox', { name: 'Enable simulated cube' }) as HTMLInputElement).checked).toBe(false);
  expect(sessionStorage.getItem(simulationKey)).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(help.getAttribute('aria-expanded')).toBe('false'));
});

test('local developer previews use the notification stack without changing real cloud settings', async () => {
  const changed = jest.fn();
  window.addEventListener(developerChanged, changed);
  render(<NotificationsProvider><DeveloperOptions /></NotificationsProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Developer options' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Enable simulated cube' }));
  expect(sessionStorage.getItem(simulationKey)).toBe('true');
  expect(simulationEnabled()).toBe(true);
  expect(changed).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Preview backup failure' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview PB' }));
  const stack = await waitFor(() => screen.getByRole('region', { name: 'Notifications' }));
  expect(within(stack).getByRole('alert', { name: 'Cloud backup' })).toBeDefined();
  expect(within(stack).getByRole('status', { name: 'Personal best' })).toBeDefined();
  fireEvent.click(within(stack).getByRole('button', { name: 'Sign in to Google' }));
  expect(within(stack).getByRole('progressbar', { name: 'Cloud backup progress' })).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Preview completed backup', exact: true }));
  expect(within(stack).getByText('Backup complete')).toBeDefined();
  fireEvent.click(within(stack).getByRole('button', { name: 'Dismiss cloud backup notification' }));
  fireEvent.click(within(stack).getByRole('button', { name: 'Dismiss personal best' }));
  expect(localStorage.getItem('cuberplus-cloud-progress')).toBeNull();
  window.removeEventListener(developerChanged, changed);
});
