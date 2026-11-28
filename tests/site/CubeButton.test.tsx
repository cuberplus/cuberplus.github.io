import { fireEvent, render, screen } from '@testing-library/react';
import { CubeButton } from '../../shared/Components/CubeConnection';
import type { SavedCube } from '../../shared/cube/connection';

let mockSnapshot: { cubes: SavedCube[]; selected: string; connection: { deviceName: string; deviceMAC?: string } | null };
jest.mock('../../shared/cube/connection', () => ({ useCubeConnection: () => mockSnapshot }));
beforeEach(() => {
  mockSnapshot = { cubes: [
    { id: 'desk', name: 'Desk cube', deviceName: 'GAN Cube', mac: 'aa:bb:cc:dd:ee:ff' },
    { id: 'travel', name: 'Travel cube', deviceName: 'Other Cube', mac: '' },
  ], selected: 'travel', connection: null };
});
test('disconnected buttons show the selected saved name and retain their accessible setup label', () => {
  render(<CubeButton connected={false} open={() => {}} />);
  expect(screen.getByRole('button', { name: 'Bluetooth cube setup' }).textContent).toContain('Travel cube');
});
test.each([undefined, 'AA:BB:CC:DD:EE:FF'])('connected name follows the actual device even after selecting another cube (%s)', deviceMAC => {
  mockSnapshot.connection = { deviceName: 'GAN Cube', deviceMAC };
  render(<CubeButton connected open={() => {}} />);
  expect(screen.getByRole('button', { name: 'Bluetooth cube setup' }).textContent).toContain('Desk cube');
});
test('an unsaved device falls back to its Bluetooth name', () => {
  mockSnapshot.connection = { deviceName: 'New cube' };
  render(<CubeButton connected open={() => {}} />);
  expect(screen.getByRole('button', { name: 'Bluetooth cube setup' }).textContent).toContain('New cube');
});
test('disconnected buttons blink until opened, without a separate control, and resume after a disconnect', () => {
  const open = jest.fn(), view = render(<CubeButton connected={false} open={open} />);
  const button = screen.getByRole('button', { name: 'Bluetooth cube setup' });
  expect(button.classList.contains('is-flashing')).toBe(true);
  expect(button.classList.contains('btn-primary')).toBe(true);
  expect(screen.queryByRole('button', { name: /flashing/ })).toBeNull();
  fireEvent.click(button);
  expect(open).toHaveBeenCalledTimes(1);
  expect(button.classList.contains('is-flashing')).toBe(false);
  view.rerender(<CubeButton connected open={open} />);
  expect(button.classList.contains('btn-outline-secondary')).toBe(true);
  expect(button.classList.contains('needs-connection')).toBe(false);
  expect(screen.queryByRole('button', { name: /flashing/ })).toBeNull();
  view.rerender(<CubeButton connected={false} open={open} />);
  expect(button.classList.contains('is-flashing')).toBe(true);
});
