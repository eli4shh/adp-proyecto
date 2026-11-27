export const LIMITE_CR_AHP = 0.10;

export const CRITERIOS_AHP = ['Costo', 'Experiencia', 'Plazo de ejecución', 'Historial'] as const;

export const PARES_AHP = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]] as const;

export interface PesosEvaluacion {
  costo: number;
  experiencia: number;
  disponibilidad: number;
  historico: number;
  comparaciones_ahp?: readonly number[];
  cr_ahp?: number;
}

export interface ResultadoAhp {
  matriz: number[][];
  pesos: PesosEvaluacion;
  cr: number;
}

const INTENSIDADES = [2, 3, 4, 5, 6, 7, 8, 9];
const ESCALA_SAATY = new Set([1, ...INTENSIDADES, ...INTENSIDADES.map((n) => 1 / n)]);

export const OPCIONES_AHP = [
  ...[...INTENSIDADES].reverse().map((n) => ({ valor: 1 / n, texto: `1/${n} · favorece el segundo` })),
  { valor: 1, texto: '1 · misma importancia' },
  ...INTENSIDADES.map((n) => ({ valor: n, texto: `${n} · favorece el primero` }))
];

export function calcularAhp(comparaciones: readonly (number | null)[]): ResultadoAhp | null {
  if (comparaciones.length !== PARES_AHP.length ||
      !PARES_AHP.every((_, i) => comparaciones[i] !== null && ESCALA_SAATY.has(comparaciones[i]!))) {
    return null;
  }

  const n = CRITERIOS_AHP.length;
  const matriz = Array.from({ length: n }, () => Array<number>(n).fill(1));
  PARES_AHP.forEach(([fila, columna], i) => {
    const valor = comparaciones[i]!;
    matriz[fila][columna] = valor;
    matriz[columna][fila] = 1 / valor;
  });

  let vector = Array<number>(n).fill(1 / n);
  let lambda: number = n;
  // Iteración de potencias sobre una matriz positiva. Con sum(vector) = 1,
  // el factor de normalización converge al autovalor principal.
  for (let iteracion = 0; iteracion < 250; iteracion++) {
    const producto = matriz.map((fila) =>
      fila.reduce((suma, valor, i) => suma + valor * vector[i], 0)
    );
    lambda = producto.reduce((suma, valor) => suma + valor, 0);
    const siguiente = producto.map((valor) => valor / lambda);
    const converge = siguiente.every((peso, i) => Math.abs(peso - vector[i]) < 1e-13);
    vector = siguiente;
    if (converge) break;
  }

  const [costo, experiencia, disponibilidad, historico] = vector;
  const cr = Math.max(0, (lambda - n) / ((n - 1) * 0.90));
  return { matriz, pesos: { costo, experiencia, disponibilidad, historico }, cr };
}

export function crRegistrado(pesos?: PesosEvaluacion | null): number | null {
  return Array.isArray(pesos?.comparaciones_ahp)
    ? (calcularAhp(pesos.comparaciones_ahp)?.cr ?? null)
    : null;
}

export function mostrarCr(pesos?: PesosEvaluacion | null): string {
  const cr = crRegistrado(pesos);
  if (cr === null) return 'CR sin registrar';
  const cumple = cr <= LIMITE_CR_AHP;
  return `CR: ${cr.toFixed(4)} (${cumple ? 'cumple' : 'supera'} el límite de 0.10)`;
}
