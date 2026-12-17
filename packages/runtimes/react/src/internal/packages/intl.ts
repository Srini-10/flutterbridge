// `package:intl` adapter backed by standard `Intl.DateTimeFormat` and `Intl.NumberFormat` (Task 5).

/** Flutter `intl` `DateFormat` backed by `Intl.DateTimeFormat`. */
export class DateFormat {
  private readonly formatter: Intl.DateTimeFormat;

  public constructor(pattern?: string, locale?: string) {
    const options: Intl.DateTimeFormatOptions =
      pattern === 'yMd'
        ? { year: 'numeric', month: 'numeric', day: 'numeric' }
        : pattern === 'yMMMd'
          ? { year: 'numeric', month: 'short', day: 'numeric' }
          : pattern === 'Hm'
            ? { hour: '2-digit', minute: '2-digit', hour12: false }
            : pattern === 'Hms'
              ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }
              : { dateStyle: 'medium' };
    this.formatter = new Intl.DateTimeFormat(locale, options);
  }

  public static yMd(locale?: string): DateFormat {
    return new DateFormat('yMd', locale);
  }
  public static yMMMd(locale?: string): DateFormat {
    return new DateFormat('yMMMd', locale);
  }
  public static Hm(locale?: string): DateFormat {
    return new DateFormat('Hm', locale);
  }
  public static Hms(locale?: string): DateFormat {
    return new DateFormat('Hms', locale);
  }

  public format(date: Date | number): string {
    return this.formatter.format(date instanceof Date ? date : new Date(date));
  }
}

/** Flutter `intl` `NumberFormat` backed by `Intl.NumberFormat`. */
export class NumberFormat {
  private readonly formatter: Intl.NumberFormat;

  public constructor(_pattern?: string, locale?: string, options: Intl.NumberFormatOptions = {}) {
    this.formatter = new Intl.NumberFormat(locale, options);
  }

  public static currency(options: { readonly locale?: string; readonly symbol?: string; readonly decimalDigits?: number } = {}): NumberFormat {
    return new NumberFormat(undefined, options.locale, {
      style: 'currency',
      currency: options.symbol === '€' ? 'EUR' : options.symbol === '£' ? 'GBP' : 'USD',
      ...(options.decimalDigits === undefined
        ? {}
        : { minimumFractionDigits: options.decimalDigits, maximumFractionDigits: options.decimalDigits }),
    });
  }

  public static compact(options: { readonly locale?: string } = {}): NumberFormat {
    return new NumberFormat(undefined, options.locale, { notation: 'compact' });
  }

  public static decimalPattern(locale?: string): NumberFormat {
    return new NumberFormat(undefined, locale, { style: 'decimal' });
  }

  public static percentPattern(locale?: string): NumberFormat {
    return new NumberFormat(undefined, locale, { style: 'percent' });
  }

  public format(value: number): string {
    return this.formatter.format(value);
  }
}
