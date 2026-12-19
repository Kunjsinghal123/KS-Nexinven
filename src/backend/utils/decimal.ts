import mongoose from 'mongoose';
import { fromPaise, paiseToFixed, toPaise } from '../../shared/decimal';

export function paiseToDec128(paise: number): mongoose.Types.Decimal128 {
  return mongoose.Types.Decimal128.fromString(paiseToFixed(paise));
}

export function toDec128(amount: number | string | mongoose.Types.Decimal128 | null | undefined): mongoose.Types.Decimal128 {
  if (amount instanceof mongoose.Types.Decimal128) return amount;
  if (amount === null || amount === undefined) return mongoose.Types.Decimal128.fromString('0.00');
  return paiseToDec128(toPaise(amount));
}

export function dec128ToPaise(val: mongoose.Types.Decimal128 | string | number | null | undefined): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return toPaise(val);
  return toPaise(val.toString());
}

export function dec128ToNumber(val: mongoose.Types.Decimal128 | string | number | null | undefined): number {
  return fromPaise(dec128ToPaise(val));
}
