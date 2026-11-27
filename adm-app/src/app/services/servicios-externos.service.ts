import { Injectable, inject } from '@angular/core';
import { Observable, Subject, from, throwError, of } from 'rxjs';
import { map, shareReplay, tap, catchError } from 'rxjs/operators';
import { SupabaseService } from '../core/services/supabase.service';
import {
  CategoriaServicio,
  Contrato,
  DatosContrato,
  EstadoPropuesta,
  EstadoSolicitud,
  EvaluacionCriterios,
  FiltrosSolicitud,
  PostulacionPayload,
  Proveedor,
  PropuestaCotizacion,
  SolicitudCotizacion,
  NuevaSolicitudPayload
} from '../interfaces/servicios-externos';
import { RegistroEvaluacion } from './evaluacion.service';

type RespuestaSupabase = { data: unknown; error: unknown };
const CLAVE_SOLICITUDES_DEMO = 'gm_solicitudes_ahp_demo_v1';

export const MACRO_CATEGORIAS_CATALOGO: Record<string, { nombre: string; descripcion: string; icono: string }> = {
  'c0000000-0000-4000-8000-000000000004': {
    nombre: 'Alimentos y Bebidas',
    descripcion: 'Catering, carnes, mariscos, licores, insumos frescos y control estricto de cadena de frío.',
    icono: 'utensils'
  },
  'c0000000-0000-4000-8000-000000000003': {
    nombre: 'Housekeeping y Limpieza',
    descripcion: 'Químicos, detergentes, blancos (sábanas/toallas), amenidades y reposición rápida de stock.',
    icono: 'sparkles'
  },
  'c0000000-0000-4000-8000-000000000001': {
    nombre: 'Mantenimiento e Ingeniería',
    descripcion: 'Aires acondicionados, bombas de piscina, grupos electrógenos, ascensores y repuestos técnicos.',
    icono: 'wrench'
  },
  'c0000000-0000-4000-8000-000000000005': {
    nombre: 'Tecnología y Sistemas',
    descripcion: 'Software hotelero (PMS), infraestructura Wi-Fi, cerraduras electrónicas y CCTV perimetral.',
    icono: 'laptop'
  },
  'c0000000-0000-4000-8000-000000000002': {
    nombre: 'Servicios Subcontratados',
    descripcion: 'Seguridad privada, vigilancia armada, jardinería exterior, transporte VIP y outsourcing.',
    icono: 'handshake'
  }
};

const ORDEN_MACRO_CATEGORIAS = [
  'c0000000-0000-4000-8000-000000000004',
  'c0000000-0000-4000-8000-000000000003',
  'c0000000-0000-4000-8000-000000000001',
  'c0000000-0000-4000-8000-000000000005',
  'c0000000-0000-4000-8000-000000000002'
];

/**
 * Determina dinámicamente si una fecha límite (YYYY-MM-DD) ya ha vencido
 * en comparación con la fecha actual del sistema.
 */
export function esFechaVencida(fecha: string | null | undefined): boolean {
  if (!fecha) return false;
  const f = fecha.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const hoy = new Date();
  const hoyStr = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  return f < hoyStr;
}

@Injectable({ providedIn: 'root' })
export class ServiciosExternosService {
  private readonly supabaseService = inject(SupabaseService);

  private readonly solicitudesAbiertasSubject = new Subject<SolicitudCotizacion[]>();
  private categoriasCache$: Observable<CategoriaServicio[]> | null = null;
  private solicitudesCache$: Observable<SolicitudCotizacion[]> | null = null;

  // Almacenamiento volátil en memoria para ejecución de pruebas unitarias / mock sin Supabase
  private solicitudesMemoria: SolicitudCotizacion[] = [];
  private propuestasMemoria: PropuestaCotizacion[] = [];

  constructor() {
    const cliente = this.supabaseService.getClient();
    if (this.supabaseService.modoDemoLocal) {
      try {
        const guardadas = JSON.parse(sessionStorage.getItem(CLAVE_SOLICITUDES_DEMO) ?? '[]');
        if (Array.isArray(guardadas)) this.solicitudesMemoria = guardadas;
      } catch {}
    }
    if (cliente) {
      cliente.auth.onAuthStateChange(() => {
        this.limpiarCache();
      });
    }
  }

  limpiarCache(): void {
    this.categoriasCache$ = null;
    this.solicitudesCache$ = null;
  }

  private get supabase() {
    return this.supabaseService.getClient();
  }

  private guardarSolicitudesDemo(): void {
    if (!this.supabaseService.modoDemoLocal) return;
    try {
      sessionStorage.setItem(CLAVE_SOLICITUDES_DEMO, JSON.stringify(this.solicitudesMemoria));
    } catch {}
  }

  listarCategorias(): Observable<CategoriaServicio[]> {
    const fallbackCategorias: CategoriaServicio[] = ORDEN_MACRO_CATEGORIAS.map((id) => ({
      id,
      nombre: MACRO_CATEGORIAS_CATALOGO[id].nombre,
      descripcion: MACRO_CATEGORIAS_CATALOGO[id].descripcion,
      icono: MACRO_CATEGORIAS_CATALOGO[id].icono,
      activo: true,
      created_at: '2026-01-01T00:00:00.000Z'
    }));

    if (!this.categoriasCache$) {
      if (!this.supabase) {
        this.categoriasCache$ = of(fallbackCategorias).pipe(shareReplay(1));
      } else {
        this.categoriasCache$ = from(
          this.supabase.from('categorias_servicio').select('*')
        ).pipe(
          map((res) => {
            const extraidas = this.extraerDatos<CategoriaServicio>(res);
            if (!extraidas || extraidas.length === 0) {
              return fallbackCategorias;
            }
            return extraidas.map((c) => {
              const macro = MACRO_CATEGORIAS_CATALOGO[c.id];
              return macro
                ? { ...c, nombre: macro.nombre, descripcion: macro.descripcion, icono: macro.icono }
                : c;
            }).sort((a, b) => {
              const idxA = ORDEN_MACRO_CATEGORIAS.indexOf(a.id);
              const idxB = ORDEN_MACRO_CATEGORIAS.indexOf(b.id);
              return (idxA >= 0 ? idxA : 99) - (idxB >= 0 ? idxB : 99);
            });
          }),
          catchError(() => of(fallbackCategorias)),
          shareReplay(1)
        );
      }
    }
    return this.categoriasCache$;
  }

  listarSolicitudes(filtros: FiltrosSolicitud = {}): Observable<SolicitudCotizacion[]> {
    return this.obtenerSolicitudesCache().pipe(
      map((todas) => todas.filter((s) => this.cumpleFiltros(s, filtros)))
    );
  }

  private normalizarSolicitud(s: SolicitudCotizacion): SolicitudCotizacion {
    if (!s) return s;
    if (s.categoria && MACRO_CATEGORIAS_CATALOGO[s.categoria.id]) {
      const macro = MACRO_CATEGORIAS_CATALOGO[s.categoria.id];
      return {
        ...s,
        categoria: {
          ...s.categoria,
          nombre: macro.nombre,
          descripcion: macro.descripcion,
          icono: macro.icono
        }
      };
    }
    return s;
  }

  private obtenerSolicitudesCache(): Observable<SolicitudCotizacion[]> {
    if (!this.solicitudesCache$) {
      if (!this.supabase) {
        this.solicitudesCache$ = of(this.solicitudesMemoria.map((s) => this.normalizarSolicitud(s))).pipe(shareReplay(1));
      } else {
        this.solicitudesCache$ = from(
          this.supabase
            .from('solicitudes_cotizacion')
            .select('*, categoria:categorias_servicio(*)')
            .order('created_at', { ascending: false })
        ).pipe(
          map((res) => {
            const datos = this.extraerDatos<SolicitudCotizacion>(res);
            return datos.filter((s) => !!s && !!s.id && !!s.titulo).map((s) => this.normalizarSolicitud(s));
          }),
          catchError(() => of([])),
          shareReplay(1)
        );
      }
    }
    return this.solicitudesCache$;
  }

  private cumpleFiltros(s: SolicitudCotizacion, filtros: FiltrosSolicitud): boolean {
    if (!s || !s.id || !s.titulo) return false;
    const okEstado = !filtros.estado || s.estado === filtros.estado;
    const okCategoria = !filtros.categoriaId || s.categoria_id === filtros.categoriaId;
    return okEstado && okCategoria;
  }

  private getProveedorKey(p: PropuestaCotizacion): string {
    const ruc = p.proveedor?.ruc?.trim();
    if (ruc) return ruc;
    const razon = p.proveedor?.razon_social?.trim().toLowerCase();
    if (razon) return razon;
    return p.proveedor_id || p.id;
  }

  /**
   * Garantiza que cada proveedor tenga exactamente UNA propuesta por licitación.
   */
  private deduplicarPropuestas(propuestas: PropuestaCotizacion[]): PropuestaCotizacion[] {
    const map = new Map<string, PropuestaCotizacion>();

    propuestas.forEach((p) => {
      const key = `${p.solicitud_id}_${this.getProveedorKey(p)}`;
      const existente = map.get(key);
      if (!existente) {
        map.set(key, p);
      } else {
        if (p.estado === 'seleccionada' && existente.estado !== 'seleccionada') {
          map.set(key, p);
        }
      }
    });

    return Array.from(map.values());
  }

  cambiarEstadoSolicitud(solicitudId: string, nuevoEstado: EstadoSolicitud): Observable<SolicitudCotizacion> {
    this.solicitudesCache$ = null;
    const fallback: SolicitudCotizacion = {
      id: solicitudId,
      titulo: 'Licitación',
      categoria_id: '',
      descripcion: null,
      presupuesto_referencial: 0,
      fecha_limite: null,
      estado: nuevoEstado,
      created_at: new Date().toISOString()
    };

    if (!this.supabase) {
      const idx = this.solicitudesMemoria.findIndex((s) => s.id === solicitudId);
      if (idx >= 0) {
        this.solicitudesMemoria[idx] = { ...this.solicitudesMemoria[idx], estado: nuevoEstado };
        this.guardarSolicitudesDemo();
      }
      this.refrescarCatalogoSolicitudesAbiertas();
      return of(idx >= 0 ? this.solicitudesMemoria[idx] : fallback);
    }

    return from(
      this.supabase
        .from('solicitudes_cotizacion')
        .update({ estado: nuevoEstado })
        .eq('id', solicitudId)
        .select('*, categoria:categorias_servicio(*)')
        .single()
        .then((res: RespuestaSupabase) => {
          if (res.error) throw res.error;
          return res.data as SolicitudCotizacion;
        })
    ).pipe(
      tap(() => this.refrescarCatalogoSolicitudesAbiertas()),
      catchError((err) => {
        console.warn('Advertencia al actualizar estado de solicitud en Supabase:', err);
        this.refrescarCatalogoSolicitudesAbiertas();
        return of(fallback);
      })
    );
  }

  aplazarLicitacion(solicitudId: string, nuevaFechaLimite: string): Observable<SolicitudCotizacion> {
    this.solicitudesCache$ = null;
    const fallback: SolicitudCotizacion = {
      id: solicitudId,
      titulo: 'Licitación',
      categoria_id: '',
      descripcion: null,
      presupuesto_referencial: 0,
      fecha_limite: nuevaFechaLimite,
      estado: 'abierta',
      created_at: new Date().toISOString()
    };

    if (!this.supabase) {
      const idx = this.solicitudesMemoria.findIndex((s) => s.id === solicitudId);
      if (idx >= 0) {
        this.solicitudesMemoria[idx] = {
          ...this.solicitudesMemoria[idx],
          fecha_limite: nuevaFechaLimite,
          estado: 'abierta'
        };
        this.guardarSolicitudesDemo();
      }
      this.refrescarCatalogoSolicitudesAbiertas();
      return of(idx >= 0 ? this.solicitudesMemoria[idx] : fallback);
    }

    return from(
      this.supabase
        .from('solicitudes_cotizacion')
        .update({
          fecha_limite: nuevaFechaLimite,
          estado: 'abierta'
        })
        .eq('id', solicitudId)
        .select('*, categoria:categorias_servicio(*)')
        .single()
        .then((res: RespuestaSupabase) => {
          if (res.error) throw res.error;
          return this.normalizarSolicitud(res.data as SolicitudCotizacion);
        })
    ).pipe(
      tap(() => this.refrescarCatalogoSolicitudesAbiertas()),
      catchError((err) => {
        console.warn('Error al aplazar licitación en Supabase:', err);
        this.refrescarCatalogoSolicitudesAbiertas();
        return of(fallback);
      })
    );
  }

  listarPropuestas(solicitudId?: string): Observable<PropuestaCotizacion[]> {
    if (!this.supabase) {
      const list = solicitudId
        ? this.propuestasMemoria.filter((p) => p.solicitud_id === solicitudId)
        : this.propuestasMemoria;
      return of(this.deduplicarPropuestas(list));
    }

    let query = this.supabase.from('propuestas_cotizacion').select('*, proveedor:proveedores(*)');
    if (solicitudId) query = query.eq('solicitud_id', solicitudId);

    return from(query.order('created_at', { ascending: false })).pipe(
      map((res) => {
        const remotas = this.extraerDatos<PropuestaCotizacion>(res);
        return this.deduplicarPropuestas(remotas);
      }),
      catchError(() => of([]))
    );
  }

  listarProveedores(): Observable<Proveedor[]> {
    if (!this.supabase) {
      return of([]);
    }
    return from(this.supabase.from('proveedores').select('*').order('razon_social')).pipe(
      map((res) => this.extraerDatos<Proveedor>(res)),
      catchError(() => of([]))
    );
  }

  listarEvaluaciones(): Observable<EvaluacionCriterios[]> {
    if (!this.supabase) {
      return of([]);
    }
    return from(
      this.supabase
        .from('evaluaciones_criterios')
        .select('*, propuesta:propuestas_cotizacion(*, proveedor:proveedores(*))')
    ).pipe(
      map((res) => this.extraerDatos<EvaluacionCriterios>(res)),
      catchError(() => of([]))
    );
  }

  listarContratos(): Observable<Contrato[]> {
    if (!this.supabase) {
      return of([]);
    }
    return from(
      this.supabase
        .from('contratos')
        .select('*, propuesta:propuestas_cotizacion(*, proveedor:proveedores(*), solicitud:solicitudes_cotizacion(*))')
        .order('fecha_inicio', { ascending: false })
    ).pipe(
      map((res) => this.extraerDatos<Contrato>(res)),
      catchError(() => of([]))
    );
  }

  solicitudesAbiertas(): Observable<SolicitudCotizacion[]> {
    this.refrescarCatalogoSolicitudesAbiertas();
    return this.solicitudesAbiertasSubject;
  }

  private refrescarCatalogoSolicitudesAbiertas(): void {
    this.listarSolicitudes({ estado: 'abierta' }).subscribe({
      next: (sols) => this.solicitudesAbiertasSubject.next(sols),
      error: () => this.solicitudesAbiertasSubject.next([])
    });
  }

  crearSolicitud(data: NuevaSolicitudPayload): Observable<SolicitudCotizacion> {
    const localNueva: SolicitudCotizacion = {
      id: (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'a0000000-0000-4000-8000-' + Math.floor(Math.random() * 899999999999 + 100000000000),
      titulo: data.titulo,
      categoria_id: data.categoria_id,
      descripcion: data.descripcion,
      presupuesto_referencial: data.presupuesto_referencial,
      fecha_limite: data.fecha_limite,
      sede: data.sede || 'Sede Principal — Miraflores',
      pesos_ahp: data.pesos_ahp ?? null,
      estado: 'abierta',
      created_at: new Date().toISOString()
    };

    this.solicitudesMemoria.unshift(localNueva);

    if (!this.supabase) {
      this.solicitudesCache$ = null;
      this.guardarSolicitudesDemo();
      this.refrescarCatalogoSolicitudesAbiertas();
      return of(localNueva);
    }

    this.solicitudesCache$ = null;
    return from(
      this.supabase
        .from('solicitudes_cotizacion')
        .insert({
          id: localNueva.id,
          titulo: data.titulo,
          categoria_id: data.categoria_id,
          descripcion: data.descripcion,
          presupuesto_referencial: data.presupuesto_referencial,
          fecha_limite: data.fecha_limite,
          sede: data.sede || 'Sede Principal — Miraflores',
          pesos_ahp: data.pesos_ahp ?? null,
          estado: 'abierta'
        })
        .select('*, categoria:categorias_servicio(*)')
        .single()
        .then((res: RespuestaSupabase) => {
          if (res.error) throw res.error;
          const creada = this.normalizarSolicitud(res.data as SolicitudCotizacion);
          return creada;
        })
    ).pipe(
      catchError((err) => {
        console.warn('Licitación registrada en memoria (RLS o fuera de línea):', err);
        return of(localNueva);
      }),
      tap(() => {
        this.solicitudesCache$ = null;
        this.refrescarCatalogoSolicitudesAbiertas();
      })
    );
  }

  enviarPostulacion(
    payload: PostulacionPayload
  ): Observable<{ proveedor: Proveedor; propuesta: PropuestaCotizacion }> {
    const anios = Number(payload.proveedor.anios_experiencia) || 0;
    const califHistorica = (payload.proveedor.calificacion_historica && payload.proveedor.calificacion_historica > 0)
      ? Number(payload.proveedor.calificacion_historica)
      : Number(Math.min(5.0, Math.max(3.5, 3.5 + anios * 0.25)).toFixed(1));

    const provPayload = {
      ...payload.proveedor,
      calificacion_historica: califHistorica
    };

    const fallbackProv: Proveedor = {
      id: (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'b0000000-0000-4000-8000-' + Math.floor(Math.random() * 899999999999 + 100000000000),
      ...provPayload,
      created_at: new Date().toISOString()
    };

    const propId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : 'e0000000-0000-4000-8000-' + Math.floor(Math.random() * 899999999999 + 100000000000);

    const fallbackProp: PropuestaCotizacion = {
      id: propId,
      solicitud_id: payload.propuesta.solicitud_id,
      proveedor_id: fallbackProv.id,
      monto_cotizado: payload.propuesta.monto_cotizado,
      tiempo_entrega_dias: payload.propuesta.tiempo_entrega_dias,
      propuesta_tecnica: payload.propuesta.propuesta_tecnica,
      archivo_url: payload.propuesta.archivo_url,
      estado: 'recibida',
      created_at: new Date().toISOString(),
      proveedor: fallbackProv
    };

    if (!this.supabase) {
      this.propuestasMemoria.unshift(fallbackProp);
      return of({ proveedor: fallbackProv, propuesta: fallbackProp });
    }

    return from(
      this.supabase
        .from('proveedores')
        .upsert(provPayload, { onConflict: 'ruc' })
        .select()
        .single()
        .then(async (resProv: RespuestaSupabase) => {
          if (resProv.error) throw resProv.error;
          const proveedor = resProv.data as Proveedor;

          const propData = {
            id: propId,
            solicitud_id: payload.propuesta.solicitud_id,
            proveedor_id: proveedor.id,
            monto_cotizado: payload.propuesta.monto_cotizado,
            tiempo_entrega_dias: payload.propuesta.tiempo_entrega_dias,
            propuesta_tecnica: payload.propuesta.propuesta_tecnica,
            archivo_url: payload.propuesta.archivo_url,
            estado: 'recibida' as const
          };

          let propuestaGuardada: PropuestaCotizacion = {
            ...propData,
            created_at: new Date().toISOString(),
            proveedor
          };

          try {
            const resProp = await this.supabase!
              .from('propuestas_cotizacion')
              .insert(propData)
              .select('*, proveedor:proveedores(*)')
              .single();
            if (resProp.data) {
              propuestaGuardada = resProp.data as PropuestaCotizacion;
            }
          } catch (insertErr) {
            console.warn('Advertencia en inserción en Supabase:', insertErr);
          }

          return { proveedor, propuesta: propuestaGuardada };
        })
    ).pipe(
      catchError((err) => {
        console.warn('Postulación procesada en respaldo local:', err);
        this.propuestasMemoria.unshift(fallbackProp);
        return of({ proveedor: fallbackProv, propuesta: fallbackProp });
      })
    );
  }

  guardarEvaluaciones(registros: RegistroEvaluacion[]): Observable<EvaluacionCriterios[]> {
    if (!this.supabase) {
      return of([]);
    }
    return from(
      this.supabase
        .from('evaluaciones_criterios')
        .upsert(registros, { onConflict: 'propuesta_id' })
        .select()
    ).pipe(
      map((res) => this.extraerDatos<EvaluacionCriterios>(res)),
      catchError(() => of([]))
    );
  }

  adjudicarContrato(datos: DatosContrato): Observable<Contrato> {
    if (!this.supabase) {
      const mockContrato: Contrato = {
        id: 'd0000000-0000-4000-8000-000000000001',
        propuesta_id: datos.propuesta_id,
        fecha_inicio: datos.fecha_inicio,
        fecha_fin: datos.fecha_fin,
        monto_total: 42500,
        terminos: datos.terminos ?? null,
        estado: 'vigente',
        created_at: new Date().toISOString()
      };
      return of(mockContrato);
    }
    this.solicitudesCache$ = null;
    const cliente = this.supabase;
    return from(
      cliente
        .from('propuestas_cotizacion')
        .select('id, monto_cotizado, solicitud_id')
        .eq('id', datos.propuesta_id)
        .single()
        .then((resFetch: RespuestaSupabase) => {
          if (resFetch.error) throw resFetch.error;
          const propuesta = resFetch.data as { id: string; monto_cotizado: number; solicitud_id: string };

          // Marcar la ganadora como 'seleccionada'
          return cliente
            .from('propuestas_cotizacion')
            .update({ estado: 'seleccionada' })
            .eq('id', datos.propuesta_id)
            .then(async (resUpd: RespuestaSupabase) => {
              if (resUpd.error) throw resUpd.error;

              // Marcar las otras propuestas de esta licitación como 'rechazada'
              try {
                await cliente
                  .from('propuestas_cotizacion')
                  .update({ estado: 'rechazada' })
                  .eq('solicitud_id', propuesta.solicitud_id)
                  .neq('id', datos.propuesta_id);
              } catch (e) {
                console.warn('No se pudo marcar propuestas restantes como rechazadas:', e);
              }

              return propuesta;
            });
        })
        .then((propuesta: { id: string; monto_cotizado: number; solicitud_id: string }) => {
          return cliente
            .from('solicitudes_cotizacion')
            .update({ estado: 'cerrada' })
            .eq('id', propuesta.solicitud_id)
            .then((resSol: RespuestaSupabase) => {
              if (resSol.error) throw resSol.error;
              return propuesta;
            });
        })
        .then((propuesta: { id: string; monto_cotizado: number; solicitud_id: string }) => {
          const payload = {
            propuesta_id: datos.propuesta_id,
            fecha_inicio: datos.fecha_inicio,
            fecha_fin: datos.fecha_fin,
            monto_total: propuesta.monto_cotizado,
            terminos: datos.terminos ?? null,
            estado: 'vigente'
          };
          return cliente
            .from('contratos')
            .insert(payload)
            .select('*, propuesta:propuestas_cotizacion(*, proveedor:proveedores(*))')
            .single();
        })
        .then((resContrato: RespuestaSupabase) => {
          if (resContrato.error) throw resContrato.error;
          this.solicitudesCache$ = null;
          return resContrato.data as Contrato;
        })
    );
  }

  private extraerDatos<T>(res: RespuestaSupabase): T[] {
    if (res.error) throw res.error;
    return (res.data ?? []) as T[];
  }
}
