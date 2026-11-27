import { TestBed } from '@angular/core/testing';
import { ServiciosExternosService, esFechaVencida } from './servicios-externos.service';
import { SupabaseService } from '../core/services/supabase.service';
import { SolicitudCotizacion } from '../interfaces/servicios-externos';
import { calcularAhp, mostrarCr } from './ahp';
import { EvaluacionService } from './evaluacion.service';

describe('ServiciosExternosService — crearSolicitud (modo mock)', () => {
  let service: ServiciosExternosService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        ServiciosExternosService,
        {
          provide: SupabaseService,
          useFactory: () =>
            ({
              usarMock: true,
              getClient: () => null
            }) as unknown as SupabaseService
        }
      ]
    });
    service = TestBed.inject(ServiciosExternosService);
  });

  it('detecta correctamente si una fecha límite está vencida', () => {
    const ayer = new Date();
    ayer.setDate(ayer.getDate() - 1);
    const yAyer = ayer.getFullYear();
    const mAyer = String(ayer.getMonth() + 1).padStart(2, '0');
    const dAyer = String(ayer.getDate()).padStart(2, '0');
    const ayerStr = `${yAyer}-${mAyer}-${dAyer}`;

    const manana = new Date();
    manana.setDate(manana.getDate() + 1);
    const yMan = manana.getFullYear();
    const mMan = String(manana.getMonth() + 1).padStart(2, '0');
    const dMan = String(manana.getDate()).padStart(2, '0');
    const mananaStr = `${yMan}-${mMan}-${dMan}`;

    const hoy = new Date();
    const yHoy = hoy.getFullYear();
    const mHoy = String(hoy.getMonth() + 1).padStart(2, '0');
    const dHoy = String(hoy.getDate()).padStart(2, '0');
    const hoyStr = `${yHoy}-${mHoy}-${dHoy}`;

    expect(esFechaVencida(ayerStr)).toBe(true);
    expect(esFechaVencida(mananaStr)).toBe(false);
    expect(esFechaVencida(hoyStr)).toBe(false);
    expect(esFechaVencida('2020-01-01')).toBe(true);
    expect(esFechaVencida('2099-12-31')).toBe(false);
    expect(esFechaVencida(null)).toBe(false);
    expect(esFechaVencida('')).toBe(false);
  });

  it('permite aplazar la licitación actualizando la fecha y reactivando a abierta', () => {
    let creada: SolicitudCotizacion | undefined;
    service
      .crearSolicitud({
        titulo: 'Licitación para aplazar',
        categoria_id: 'c0000000-0000-4000-8000-000000000001',
        descripcion: 'Prueba de aplazamiento',
        presupuesto_referencial: 15000,
        fecha_limite: '2026-11-19'
      })
      .subscribe((s) => (creada = s));

    expect(creada).toBeDefined();

    let aplazada: SolicitudCotizacion | undefined;
    service.aplazarLicitacion(creada!.id, '2026-12-01').subscribe((res) => {
      aplazada = res;
    });

    expect(aplazada).toBeDefined();
    expect(aplazada!.fecha_limite).toBe('2026-12-01');
    expect(aplazada!.estado).toBe('abierta');
  });

  it('publica una licitación en abierta y la emite en el catálogo reactivo', () => {
    const catalogo: SolicitudCotizacion[] = [];
    service.solicitudesAbiertas().subscribe({
      next: (sols) => {
        catalogo.length = 0;
        catalogo.push(...sols);
      }
    });

    let creada: SolicitudCotizacion | undefined;
    service
      .crearSolicitud({
        titulo: 'Servicio de mantenimiento de grupos electrógenos',
        categoria_id: 'c0000000-0000-4000-8000-000000000001',
        descripcion: 'Mantenimiento preventivo y correctivo de plantas eléctricas del resort.',
        presupuesto_referencial: 42000,
        fecha_limite: '2026-12-15'
      })
      .subscribe((s) => (creada = s));

    expect(creada).toBeDefined();
    expect(creada!.estado).toBe('abierta');
    expect(creada!.titulo).toBe('Servicio de mantenimiento de grupos electrógenos');
    expect(creada!.presupuesto_referencial).toBe(42000);
    expect(creada!.fecha_limite).toBe('2026-12-15');
    // UUID v4 válido: solo dígitos hexadecimales.
    expect(creada!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(catalogo.some((s) => s.id === creada!.id)).toBe(true);
  });

  it('listarSolicitudes({ estado: "abierta" }) incluye la licitación recién publicada', () => {
    service
      .crearSolicitud({
        titulo: 'Seguridad perimetral nocturna',
        categoria_id: 'c0000000-0000-4000-8000-000000000002',
        descripcion: 'Vigilancia del perímetro del resort por 6 meses.',
        presupuesto_referencial: 90000,
        fecha_limite: '2027-01-31'
      })
      .subscribe(() => undefined);

    let abiertas: SolicitudCotizacion[] = [];
    service.listarSolicitudes({ estado: 'abierta' }).subscribe((sols) => (abiertas = sols));

    expect(abiertas.some((s) => s.titulo === 'Seguridad perimetral nocturna')).toBe(true);
    expect(abiertas.every((s) => s.estado === 'abierta')).toBe(true);
  });

  it('mantiene el CR y los pesos de una licitación al cambiar su categoría', () => {
    const evaluacion = new EvaluacionService();
    const categoriaId = 'c0000000-0000-4000-8000-000000000001';
    const comparaciones = [3, 2, 4, 1 / 2, 2, 3];
    const inicial = calcularAhp(comparaciones)!;
    try {
      evaluacion.setPesosDeCategoria(categoriaId, {
        ...inicial.pesos,
        comparaciones_ahp: comparaciones,
        cr_ahp: inicial.cr
      });
      service.crearSolicitud({
        titulo: 'Validación CP-24',
        categoria_id: categoriaId,
        descripcion: 'Matriz de prueba',
        presupuesto_referencial: 1000,
        fecha_limite: '2099-12-31',
        pesos_ahp: evaluacion.getPesosDeCategoria(categoriaId)
      }).subscribe();

      const nueva = calcularAhp([1, 1, 1, 1, 1, 1])!;
      evaluacion.setPesosDeCategoria(categoriaId, {
        ...nueva.pesos,
        comparaciones_ahp: [1, 1, 1, 1, 1, 1],
        cr_ahp: nueva.cr
      });

      service.listarSolicitudes().subscribe(([solicitud]) => {
        expect(mostrarCr(solicitud.pesos_ahp)).toContain('0.0115');
        expect(solicitud.pesos_ahp?.costo).toBeCloseTo(0.46729598, 7);
        expect(mostrarCr(evaluacion.getPesosDeCategoria(categoriaId))).toContain('0.0000');
      });
    } finally {
      evaluacion.restablecerPesosCategoria(categoriaId);
    }
  });
});
