import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription, forkJoin } from 'rxjs';
import Swal from 'sweetalert2';
import { ServiciosExternosService, esFechaVencida } from '../../services/servicios-externos.service';
import { SunatService } from '../../services/sunat.service';
import { CategoriaServicio, SolicitudCotizacion } from '../../interfaces/servicios-externos';

/**
 * Formulario público de postulación de proveedores (ruta /postulacion).
 * Permite a empresas externas elegir una solicitud abierta, registrar su ficha
 * (RUC, razón social, contacto) y enviar su propuesta económica/técnica.
 */
interface ArchivoAdjunto {
  nombre: string;
  tamanoBytes: number;
  tamanoTexto: string;
  base64: string;
}

@Component({
  selector: 'app-postulacion',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './reserva-form.html',
  styleUrls: ['./reserva-form.css']
})
export class ReservaFormComponent implements OnInit, OnDestroy {
  readonly maxArchivos = 3;
  readonly maxTotalBytes = 10 * 1024 * 1024;

  solicitudes: SolicitudCotizacion[] = [];
  categorias: CategoriaServicio[] = [];
  cargando = true;
  enviando = false;
  archivosAdjuntos: ArchivoAdjunto[] = [];
  form!: FormGroup;

  // Estado de validación OpenRUC / SUNAT
  consultandoRuc = false;
  sunatVerificado = false;
  sunatError: string | null = null;
  razonSocialBloqueada = false;

  private suscripciones: Subscription[] = [];

  constructor(
    private fb: FormBuilder,
    private servicios: ServiciosExternosService,
    private sunatService: SunatService,
    private ruta: ActivatedRoute,
    private router: Router
  ) {}

  ngOnInit() {
    this.inicializarFormulario();
    this.cargarCatalogo();
  }

  ngOnDestroy() {
    this.suscripciones.forEach((s) => s.unsubscribe());
  }

  get f() {
    return this.form.controls;
  }

  get solicitudSeleccionada(): SolicitudCotizacion | undefined {
    const id = this.form.get('solicitud_id')?.value;
    return this.solicitudes.find((s) => s.id === id);
  }

  get esLicitacionVencida(): boolean {
    return esFechaVencida(this.solicitudSeleccionada?.fecha_limite);
  }

  esVencida(fecha: string | null | undefined): boolean {
    return esFechaVencida(fecha);
  }

  get ahorroProyectado(): number {
    const ref = this.solicitudSeleccionada?.presupuesto_referencial ?? 0;
    const monto = Number(this.form.get('monto_cotizado')?.value) || 0;
    return ref - monto;
  }

  private inicializarFormulario() {
    this.form = this.fb.group({
      solicitud_id: ['', Validators.required],
      ruc: ['', [Validators.required, Validators.pattern(/^20\d{9}$/)]],
      razon_social: ['', Validators.required],
      nombre_contacto: ['', Validators.required],
      telefono: ['', [Validators.required, Validators.pattern(/^\d{9}$/)]],
      email: ['', [Validators.required, Validators.email]],
      anios_experiencia: [0, [Validators.required, Validators.min(0), Validators.max(60)]],
      monto_cotizado: [null, [Validators.required, Validators.min(1)]],
      tiempo_entrega_dias: [null, [Validators.required, Validators.min(1), Validators.max(365)]],
      propuesta_tecnica: ['', Validators.required],
      archivo_url: ['', Validators.required],
      declaracion_integridad: [false, Validators.requiredTrue]
    });

    // Limita el teléfono a un máximo de 9 dígitos numéricos
    this.suscripciones.push(
      this.form.get('telefono')!.valueChanges.subscribe((rawVal) => {
        const soloDigitos = (rawVal || '').replace(/\D/g, '').slice(0, 9);
        if (soloDigitos !== (rawVal || '')) {
          this.form.patchValue({ telefono: soloDigitos }, { emitEvent: false });
        }
      })
    );

    // Escucha en tiempo real de cambios en el RUC para consulta con OpenRUC
    this.suscripciones.push(
      this.form.get('ruc')!.valueChanges.subscribe((rawVal) => {
        const val = (rawVal || '').trim();
        if (val.length === 11) {
          if (val.startsWith('20')) {
            this.verificarRucConSunat(val);
          } else {
            this.consultandoRuc = false;
            this.sunatVerificado = false;
            this.razonSocialBloqueada = false;
            this.sunatError = 'El RUC debe iniciar con 20 (Personas Jurídicas para licitaciones).';
            this.form.patchValue({ razon_social: '' }, { emitEvent: false });
          }
        } else {
          this.consultandoRuc = false;
          if (this.sunatVerificado || this.razonSocialBloqueada || this.sunatError) {
            this.sunatVerificado = false;
            this.razonSocialBloqueada = false;
            this.sunatError = null;
            this.form.patchValue({ razon_social: '' }, { emitEvent: false });
          }
        }
      })
    );
  }

  private verificarRucConSunat(ruc: string) {
    this.consultandoRuc = true;
    this.sunatError = null;
    this.sunatVerificado = false;
    this.razonSocialBloqueada = false;

    this.sunatService.consultarRuc(ruc).subscribe({
      next: (data) => {
        this.consultandoRuc = false;
        if (data && data.razon_social) {
          const activo = (data.estado || '').toUpperCase() === 'ACTIVO';
          const habido = (data.condicion || '').toUpperCase() === 'HABIDO';

          if (activo && habido) {
            this.sunatVerificado = true;
            this.razonSocialBloqueada = true;
            this.sunatError = null;
            this.form.patchValue({ razon_social: data.razon_social }, { emitEvent: false });
          } else {
            this.sunatVerificado = false;
            this.razonSocialBloqueada = false;
            this.sunatError = `Empresa no apta para licitar: figura en SUNAT como ${data.estado || 'INACTIVA'} / ${data.condicion || 'NO HABIDA'}.`;
            this.form.patchValue({ razon_social: '' }, { emitEvent: false });
          }
        } else {
          this.sunatVerificado = false;
          this.razonSocialBloqueada = false;
          this.sunatError = 'RUC no encontrado en SUNAT. Verifique el número ingresado.';
          this.form.patchValue({ razon_social: '' }, { emitEvent: false });
        }
      },
      error: () => {
        this.consultandoRuc = false;
        this.sunatVerificado = false;
        this.razonSocialBloqueada = false;
        this.sunatError = 'No se pudo verificar el RUC ante SUNAT en este momento.';
      }
    });
  }

  private cargarCatalogo() {
    // Carga paralela de catálogo y solicitudes abiertas (forkJoin).
    this.suscripciones.push(
      forkJoin({
        categorias: this.servicios.listarCategorias(),
        solicitudes: this.servicios.listarSolicitudes({ estado: 'abierta' })
      }).subscribe({
        next: (datos) => {
          this.categorias = datos.categorias;
          this.solicitudes = datos.solicitudes;
          this.cargando = false;
          this.seleccionarSolicitudDesdeQuery();
        },
        error: () => {
          this.cargando = false;
        }
      })
    );
    // Stream reactivo: las licitaciones recién publicadas aparecen al instante.
    this.suscripciones.push(
      this.servicios.solicitudesAbiertas().subscribe({
        next: (sols) => {
          this.solicitudes = sols;
          this.cargando = false;
          this.seleccionarSolicitudDesdeQuery();
        },
        error: () => {
          this.cargando = false;
        }
      })
    );
  }

  /** Preselecciona la licitación indicada vía `?solicitudId=<ID>` o la primera disponible. */
  private seleccionarSolicitudDesdeQuery() {
    const id = this.ruta.snapshot.queryParamMap.get('solicitudId');
    if (id && this.solicitudes.some((s) => s.id === id)) {
      this.form.patchValue({ solicitud_id: id });
      return;
    }
    // Si no viene parámetro en la URL y aún no se ha seleccionado ninguna, seleccionamos la primera activa
    if (this.solicitudes.length > 0 && !this.form.get('solicitud_id')?.value) {
      this.form.patchValue({ solicitud_id: this.solicitudes[0].id });
    }
  }

  formatoTituloSolicitud(s: SolicitudCotizacion): string {
    if (!s) return '';
    const vencida = esFechaVencida(s.fecha_limite);
    const prefijo = vencida ? '[PLAZO VENCIDO] ' : '';
    const sedeTexto = s.sede ? ` · ${s.sede.replace('Sede Principal — ', 'Sede ')}` : '';
    if (s.titulo.startsWith('LIC-')) return `${prefijo}${s.titulo}${sedeTexto}`;
    const codigo = s.id.startsWith('a0000000-0000-4000-8000-')
      ? s.id.slice(-3).toUpperCase()
      : s.id.slice(0, 3).toUpperCase();
    return `${prefijo}LIC-2025-${codigo}: ${s.titulo}${sedeTexto}`;
  }

  categoriaNombre(id: string): string {
    return this.categorias.find((c) => c.id === id)?.nombre ?? '—';
  }

  get totalBytesAdjuntos(): number {
    return this.archivosAdjuntos.reduce((acc, a) => acc + a.tamanoBytes, 0);
  }

  get totalTamanoTexto(): string {
    const bytes = this.totalBytesAdjuntos;
    const mb = bytes / (1024 * 1024);
    return mb < 1 ? `${Math.round(bytes / 1024)} KB` : `${mb.toFixed(2)} MB`;
  }

  onArchivoSeleccionado(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      this.procesarArchivos(Array.from(input.files));
      input.value = '';
    }
  }

  onArchivoSoltado(event: DragEvent) {
    event.preventDefault();
    if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
      this.procesarArchivos(Array.from(event.dataTransfer.files));
    }
  }

  private procesarArchivos(files: File[]) {
    for (const file of files) {
      if (this.archivosAdjuntos.length >= this.maxArchivos) {
        Swal.fire('Límite alcanzado', `Solo puedes adjuntar hasta ${this.maxArchivos} documentos PDF.`, 'warning');
        break;
      }
      const esPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      if (!esPdf) {
        Swal.fire('Formato inválido', `"${file.name}" no es un archivo PDF válido.`, 'warning');
        continue;
      }
      if (this.totalBytesAdjuntos + file.size > this.maxTotalBytes) {
        Swal.fire('Peso máximo excedido', 'El peso total de los documentos adjuntos no debe superar los 10 MB.', 'warning');
        break;
      }

      const mb = file.size / (1024 * 1024);
      const tamanoTexto = mb < 1 ? `${Math.max(1, Math.round(file.size / 1024))} KB` : `${mb.toFixed(2)} MB`;

      const reader = new FileReader();
      reader.onload = () => {
        if (this.archivosAdjuntos.length >= this.maxArchivos) return;
        if (this.totalBytesAdjuntos + file.size > this.maxTotalBytes) return;
        this.archivosAdjuntos.push({
          nombre: file.name,
          tamanoBytes: file.size,
          tamanoTexto,
          base64: reader.result as string
        });
        this.sincronizarControlArchivos();
      };
      reader.readAsDataURL(file);
    }
  }

  private sincronizarControlArchivos() {
    this.form.patchValue({
      archivo_url: this.archivosAdjuntos.map((a) => a.nombre).join(', ')
    });
    this.form.get('archivo_url')?.markAsTouched();
  }

  eliminarArchivo(indice: number) {
    this.archivosAdjuntos.splice(indice, 1);
    this.sincronizarControlArchivos();
  }

  verArchivo(indice: number) {
    const adj = this.archivosAdjuntos[indice];
    if (!adj) return;
    if (adj.base64) {
      const win = window.open();
      if (win) {
        win.document.write(
          `<iframe src="${adj.base64}" frameborder="0" style="border:0; top:0; left:0; bottom:0; right:0; width:100%; height:100%;" allowfullscreen></iframe>`
        );
      }
    } else {
      Swal.fire('Documento adjunto', `Archivo: ${adj.nombre}`, 'info');
    }
  }

  onSubmit() {
    if (this.esLicitacionVencida) {
      Swal.fire({
        icon: 'error',
        title: 'Licitación Fuera de Plazo',
        text: `El plazo de postulación para "${this.solicitudSeleccionada?.titulo}" finalizó el ${this.solicitudSeleccionada?.fecha_limite}. No es posible registrar nuevas propuestas a menos que el comité de compras aplace la fecha límite.`,
        confirmButtonColor: '#2563eb'
      });
      return;
    }

    if (this.form.invalid) {
      Object.values(this.form.controls).forEach((c) => c.markAsTouched());
      Swal.fire('Atención', 'Revisa los campos marcados en rojo e inténtalo de nuevo.', 'warning');
      return;
    }

    if (!this.sunatVerificado) {
      Swal.fire(
        'Validación SUNAT Requerida',
        this.sunatError || 'Debe ingresar un RUC 20 activo y habido validado por SUNAT.',
        'warning'
      );
      return;
    }

    if (this.archivosAdjuntos.length === 0) {
      Swal.fire({
        icon: 'warning',
        title: 'Expediente técnico obligatorio',
        text: 'Debe adjuntar al menos un documento PDF para completar su postulación.'
      });
      return;
    }

    if (this.totalBytesAdjuntos > this.maxTotalBytes) {
      Swal.fire('Peso máximo excedido', 'El total de documentos adjuntos supera los 10 MB permitidos.', 'warning');
      return;
    }

    const v = this.form.getRawValue();
    this.enviando = true;
    Swal.fire({
      title: 'Enviando postulación...',
      text: 'Estamos registrando tu propuesta, por favor espera.',
      allowOutsideClick: false,
      didOpen: () => Swal.showLoading()
    });

    const aniosExp = Number(v.anios_experiencia) || 0;
    const califHistorica = Number(Math.min(5.0, Math.max(3.5, 3.5 + aniosExp * 0.25)).toFixed(1));
    const archivoSerializado = this.archivosAdjuntos.length === 1
      ? this.archivosAdjuntos[0].base64
      : JSON.stringify(this.archivosAdjuntos.map((a) => ({
          nombre: a.nombre,
          tamano: a.tamanoTexto,
          data: a.base64
        })));

    this.servicios
      .enviarPostulacion({
        proveedor: {
          ruc: v.ruc,
          razon_social: v.razon_social,
          nombre_contacto: v.nombre_contacto,
          telefono: v.telefono,
          email: v.email,
          anios_experiencia: aniosExp,
          calificacion_historica: califHistorica
        },
        propuesta: {
          solicitud_id: v.solicitud_id,
          monto_cotizado: Number(v.monto_cotizado),
          tiempo_entrega_dias: Number(v.tiempo_entrega_dias),
          propuesta_tecnica: v.propuesta_tecnica,
          archivo_url: archivoSerializado
        }
      })
      .subscribe({
        next: () => {
          this.enviando = false;
          Swal.fire({
            icon: 'success',
            title: '¡Postulación registrada!',
            text: 'Tu propuesta fue recibida y quedará disponible para la evaluación del equipo de compras.',
            confirmButtonText: 'Entendido'
          }).then(() => {
            this.sunatVerificado = false;
            this.sunatError = null;
            this.razonSocialBloqueada = false;
            this.consultandoRuc = false;

            this.form.reset({
              anios_experiencia: 0,
              solicitud_id: this.solicitudes.length ? this.solicitudes[0].id : '',
              ruc: '',
              razon_social: '',
              nombre_contacto: '',
              telefono: '',
              email: '',
              monto_cotizado: null,
              tiempo_entrega_dias: null,
              propuesta_tecnica: '',
              archivo_url: '',
              declaracion_integridad: false
            });
            this.archivosAdjuntos = [];
          });
        },
        error: () => {
          this.enviando = false;
          Swal.fire('Error', 'No se pudo enviar tu postulación. Inténtalo nuevamente.', 'error');
        }
      });
  }

  irA(ruta: string) {
    this.router.navigate([ruta]);
  }
}
