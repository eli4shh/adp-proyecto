import { calcularAhp, LIMITE_CR_AHP, mostrarCr } from './ahp';

describe('Razón de consistencia AHP', () => {
  it('reproduce el caso válido CP-24 y obtiene pesos normalizados', () => {
    const resultado = calcularAhp([3, 2, 4, 1 / 2, 2, 3])!;
    expect(resultado.cr).toBeCloseTo(0.01147536974, 10);
    expect(resultado.cr).toBeLessThanOrEqual(LIMITE_CR_AHP);
    expect(resultado.matriz[1][0]).toBe(1 / 3);
    expect(resultado.matriz[0][2]).toBe(2);
    expect(resultado.matriz[2][0]).toBe(1 / 2);
    expect(resultado.pesos.costo).toBeCloseTo(0.46729598, 7);
    expect(resultado.pesos.experiencia).toBeCloseTo(0.16008848, 7);
    expect(resultado.pesos.disponibilidad).toBeCloseTo(0.27718059, 7);
    expect(resultado.pesos.historico).toBeCloseTo(0.09543495, 7);
    expect(Object.values(resultado.pesos).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it('supera el límite al cambiar solo Costo frente a Plazo y su recíproco', () => {
    const resultado = calcularAhp([3, 1 / 7, 4, 1 / 2, 2, 3])!;
    expect(resultado.cr).toBeCloseTo(0.27229636187, 10);
    expect(resultado.cr).toBeGreaterThan(LIMITE_CR_AHP);
    expect(resultado.matriz[2][0]).toBe(7);
  });

  it('muestra cero de inconsistencia cuando todos los criterios tienen igual prioridad', () => {
    const resultado = calcularAhp([1, 1, 1, 1, 1, 1])!;
    expect(resultado.cr).toBe(0);
    expect(resultado.pesos.costo).toBe(0.25);
  });

  it('requiere seis comparaciones válidas y conserva el estado de datos históricos', () => {
    expect(calcularAhp([3, 2, 4, null, 2, 3])).toBeNull();
    expect(calcularAhp([3, 0, 4, 1 / 2, 2, 3])).toBeNull();
    expect(calcularAhp([3, 2, 4, 1 / 2, 2, 10])).toBeNull();
    expect(mostrarCr({ costo: 0.35, experiencia: 0.25, disponibilidad: 0.2, historico: 0.2 }))
      .toBe('CR sin registrar');
  });
});
