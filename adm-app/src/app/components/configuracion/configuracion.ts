import { Component, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import Swal from 'sweetalert2';
import type { User } from '@supabase/supabase-js';
import { AuthService } from '../../core/services/auth.service';
import {
  EvaluacionService,
  ConfiguracionCategoria
} from '../../services/evaluacion.service';
import {
  calcularAhp,
  CRITERIOS_AHP,
  LIMITE_CR_AHP,
  PARES_AHP,
  pesosConMatriz,
  ResultadoAhp
} from '../../services/ahp';

const NOMBRES_COMPARACION = ['El costo', 'La experiencia', 'El plazo', 'El historial'];
const INTENSIDADES_VISIBLES = [[2, 'un poco'], [3, 'algo'], [4, 'bastante'], [7, 'mucho']] as const;

function opcionesDeComparacion(primero: string, segundo: string, valorGuardado: number) {
  const opciones = [
    ...INTENSIDADES_VISIBLES.map(([valor, grado]) => ({ valor, texto: `${primero} importa ${grado} más` })),
    { valor: 1, texto: 'Ambos importan igual' },
    ...INTENSIDADES_VISIBLES.map(([valor, grado]) => ({ valor: 1 / valor, texto: `${segundo} importa ${grado} más` }))
  ];
  if (!opciones.some((opcion) => opcion.valor === valorGuardado)) {
    const preferido = valorGuardado > 1 ? primero : segundo;
    opciones.push({ valor: valorGuardado, texto: `${preferido} importa más (preferencia guardada)` });
  }
  return opciones;
}

@Component({
  selector: 'app-configuracion',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './configuracion.html',
  styleUrls: ['./configuracion.css']
})
export class ConfiguracionComponent implements OnInit {
  categoriasDisponibles: ConfiguracionCategoria[] = [];
  categoriaSeleccionadaId = 'c0000000-0000-4000-8000-000000000004';

  readonly criterios = CRITERIOS_AHP;
  readonly criteriosVisuales = [
    {
      key: 'costo' as const,
      nombre: 'Costo Económico',
      desc: 'Menor presupuesto cotizado recibe mayor puntaje',
      color: 'blue',
      corto: 'Costo'
    },
    {
      key: 'experiencia' as const,
      nombre: 'Experiencia y Certificaciones',
      desc: 'Años comprobados de servicio en el rubro hotelero',
      color: 'green',
      corto: 'Exp.'
    },
    {
      key: 'disponibilidad' as const,
      nombre: 'Tiempo de Disponibilidad',
      desc: 'Capacidad de respuesta inmediata y días de entrega',
      color: 'amber',
      corto: 'Plazo'
    },
    {
      key: 'historico' as const,
      nombre: 'Récord Histórico de Cumplimiento',
      desc: 'Evaluación acumulada en contratos y licitaciones previas',
      color: 'purple',
      corto: 'Historial'
    }
  ] as const;
  readonly pares = PARES_AHP;
  readonly nombresCortos = ['Costo', 'Experiencia', 'Plazo', 'Historial'];
  opcionesPorPar: ReturnType<typeof opcionesDeComparacion>[] = [];
  comparaciones: number[] = [];
  resultado: ResultadoAhp | null = null;
  recomendado = false;
  private editadoSinGuardar = false;

  constructor(
    private evaluacionService: EvaluacionService,
    private auth: AuthService,
    private router: Router
  ) {
    this.evaluacionService.cambioPesos$.pipe(takeUntilDestroyed()).subscribe(() => {
      if (!this.editadoSinGuardar) this.cargarPerfil();
    });
  }

  ngOnInit() {
    this.categoriasDisponibles = this.evaluacionService.getListaCategoriasConfigurables();
    if (this.categoriasDisponibles.length > 0) {
      this.categoriaSeleccionadaId = this.categoriasDisponibles[0].id;
      this.cargarPerfil();
    }
  }

  get categoriaActual(): ConfiguracionCategoria | undefined {
    return this.categoriasDisponibles.find((c) => c.id === this.categoriaSeleccionadaId);
  }

  seleccionarCategoria(id: string) {
    if (id === this.categoriaSeleccionadaId) return;
    this.categoriaSeleccionadaId = id;
    this.editadoSinGuardar = false;
    this.cargarPerfil();
  }

  private cargarPerfil(soloRecomendado = false): void {
    const perfil = this.evaluacionService.getPerfilAhpCategoria(this.categoriaSeleccionadaId, soloRecomendado);
    this.resultado = perfil?.resultado ?? null;
    this.recomendado = perfil?.recomendado ?? false;
    this.comparaciones = perfil ? [...perfil.comparaciones] : [];
    this.opcionesPorPar = perfil ? this.pares.map(([primero, segundo], indice) =>
      opcionesDeComparacion(NOMBRES_COMPARACION[primero], NOMBRES_COMPARACION[segundo], this.comparaciones[indice])
    ) : [];
  }

  restablecer(): void {
    this.editadoSinGuardar = false;
    this.cargarPerfil(true);
    if (this.resultado && this.esValido) {
      this.evaluacionService.setPesosDeCategoria(
        this.categoriaSeleccionadaId,
        pesosConMatriz(this.resultado, this.comparaciones)
      );
      this.categoriasDisponibles = this.evaluacionService.getListaCategoriasConfigurables();
    }

    Swal.fire({
      icon: 'info',
      title: 'Valores restablecidos',
      text: `Se aplicaron las prioridades recomendadas para "${this.categoriaActual?.nombre}".`,
      timer: 1600,
      showConfirmButton: false
    });
  }

  actualizarComparacion(indice: number, valor: number): void {
    this.editadoSinGuardar = true;
    this.comparaciones[indice] = valor;
    this.resultado = calcularAhp(this.comparaciones);
  }

  get esValido(): boolean {
    return this.resultado !== null && this.resultado.cr <= LIMITE_CR_AHP;
  }

  guardar() {
    if (!this.resultado || !this.esValido) return;
    const nuevosPesos = pesosConMatriz(this.resultado, this.comparaciones);
    this.editadoSinGuardar = false;
    this.recomendado = false;
    this.evaluacionService.setPesosDeCategoria(this.categoriaSeleccionadaId, nuevosPesos);
    this.categoriasDisponibles = this.evaluacionService.getListaCategoriasConfigurables();

    Swal.fire({
      icon: 'success',
      title: 'Configuración guardada',
      text: `Los pesos se usarán en las próximas licitaciones de ${this.categoriaActual?.nombre}.`,
      timer: 2200,
      showConfirmButton: false
    });
  }

  get usuarioActual(): User | null {
    return this.auth.usuarioActual;
  }

  get nombreUsuario(): string {
    const u = this.usuarioActual;
    if (!u) return 'Valeria Soto';
    const meta = u.user_metadata;
    if (meta && typeof meta['nombre'] === 'string' && meta['nombre'].trim()) {
      return meta['nombre'].trim();
    }
    if (meta && typeof meta['full_name'] === 'string' && meta['full_name'].trim()) {
      return meta['full_name'].trim();
    }
    if (meta && typeof meta['name'] === 'string' && meta['name'].trim()) {
      return meta['name'].trim();
    }
    if (u.email) {
      const alias = u.email.split('@')[0];
      return alias
        .split(/[._-]/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    }
    return 'Valeria Soto';
  }

  get rolUsuario(): string {
    const u = this.usuarioActual;
    if (!u) return 'Jefa de Compras & Licitaciones';
    const meta = u.user_metadata;
    if (meta && typeof meta['rol'] === 'string' && meta['rol'].trim()) {
      return meta['rol'].trim();
    }
    if (meta && typeof meta['cargo'] === 'string' && meta['cargo'].trim()) {
      return meta['cargo'].trim();
    }
    return 'Jefa de Compras & Licitaciones';
  }

  get inicialesUsuario(): string {
    const nombre = this.nombreUsuario.trim();
    if (!nombre) return 'VS';
    const palabras = nombre.split(/\s+/).filter(Boolean);
    if (palabras.length >= 2) {
      return (palabras[0][0] + palabras[1][0]).toUpperCase();
    }
    return nombre.slice(0, 2).toUpperCase();
  }

  verPerfil() {
    const u = this.usuarioActual;
    const correo = u?.email ?? 'valeria.soto@grandmarina.pe';
    const id = u?.id ? u.id.slice(0, 8) + '…' : 'USR-CORP-441';

    Swal.fire({
      title: 'Perfil de Usuario',
      html: `
        <div style="text-align: left; padding: 6px 0; font-size: 13.5px; color: #1e293b;">
          <div style="display: flex; align-items: center; gap: 14px; margin-bottom: 16px; padding-bottom: 14px; border-bottom: 1px solid #e2e8f0;">
            <div style="width: 48px; height: 48px; border-radius: 50%; background: #2563eb; color: #fff; font-weight: 700; font-size: 18px; display: flex; align-items: center; justify-content: center;">
              ${this.inicialesUsuario}
            </div>
            <div>
              <div style="font-size: 16px; font-weight: 700; color: #0f172a;">${this.nombreUsuario}</div>
              <div style="color: #2563eb; font-weight: 600; font-size: 12.5px;">${this.rolUsuario}</div>
            </div>
          </div>
          <div style="display: grid; gap: 8px; font-size: 13px;">
            <div><strong style="color: #64748b;">Correo institucional:</strong> <span style="color: #0f172a;">${correo}</span></div>
            <div><strong style="color: #64748b;">Organización:</strong> <span style="color: #0f172a;">Grand Marina Resort &amp; Convention Center</span></div>
            <div><strong style="color: #64748b;">Área:</strong> <span style="color: #0f172a;">Dirección de Compras, Licitaciones y Servicios</span></div>
            <div><strong style="color: #64748b;">ID de Sesión:</strong> <code style="background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 11.5px; color: #475569;">${id}</code></div>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Cerrar Sesión',
      confirmButtonColor: '#ef4444',
      cancelButtonText: 'Cerrar',
      cancelButtonColor: '#64748b'
    }).then((res) => {
      if (res.isConfirmed) {
        this.cerrarSesion();
      }
    });
  }

  cerrarSesion() {
    Swal.fire({
      title: '¿Cerrar sesión?',
      text: 'Se finalizará tu sesión en el sistema de adquisiciones corporativas.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Sí, cerrar sesión',
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#2563eb',
      cancelButtonColor: '#64748b'
    }).then((res) => {
      if (res.isConfirmed) {
        this.auth.cerrarSesion().then(() => {
          Swal.fire({
            icon: 'success',
            title: 'Sesión finalizada',
            text: 'Has cerrado sesión exitosamente.',
            timer: 1200,
            showConfirmButton: false
          }).then(() => {
            this.router.navigate(['/login']);
          });
        });
      }
    });
  }
}
