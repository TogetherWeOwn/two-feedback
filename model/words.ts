const INCH = 0.0254;

/** A height the way people say it, such as "1.82 m (6 ft 0 in)" or "9.4 cm (3.7 in)". */
export function heightInWords(meters: number) {
	const decimals = meters < 0.1 ? 1 : 0;
	const rounded = meters.toFixed(2 + decimals);
	const metric = meters >= 1 ? `${rounded} m` : `${(Number(rounded) * 100).toFixed(decimals)} cm`;
	const inches = meters / INCH;
	if (inches < 12) return `${metric} (${inches.toFixed(1)} in)`;
	const whole = Math.round(inches);
	const feet = Math.floor(whole / 12);
	// Nobody counts the inches of a building.
	if (feet >= 20) return `${metric} (${Math.round(inches / 12)} ft)`;
	return `${metric} (${feet} ft ${whole % 12} in)`;
}
