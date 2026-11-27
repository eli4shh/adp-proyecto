import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { from } from 'rxjs';
import Swal from 'sweetalert2';
import { AuthService } from '../../core/services/auth.service';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './login.html',
  styleUrls: ['./login.css']
})
export class LoginComponent {
  form!: FormGroup;
  enviando = false;
  mostrarPassword = false;
  errorMsg = '';

  constructor(
    private fb: FormBuilder,
    private auth: AuthService,
    private router: Router,
    private ruta: ActivatedRoute
  ) {
    this.form = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(6)]]
    });
  }

  get f() {
    return this.form.controls;
  }

  get modoDemoLocal(): boolean {
    return this.auth.modoDemoLocal;
  }

  iniciarDemoLocal(): void {
    this.auth.iniciarDemoLocal();
    if (this.auth.tieneSesion) this.router.navigateByUrl(this.destinoTrasLogin);
  }

  get destinoTrasLogin(): string {
    const redirigir = this.ruta.snapshot.queryParamMap.get('redirectTo');
    return redirigir && redirigir.startsWith('/') ? redirigir : '/bandeja';
  }

  onSubmit() {
    if (this.form.invalid) {
      Object.values(this.form.controls).forEach((c) => c.markAsTouched());
      Swal.fire('Atención', 'Ingresa tu correo corporativo y tu contraseña.', 'warning');
      return;
    }

    const v = this.form.value;
    this.enviando = true;

    from(this.auth.iniciarSesion(v.email as string, v.password as string)).subscribe({
      next: (usuario) => {
        this.enviando = false;
        const correo = usuario.email ?? '';
        Swal.close();
        Swal.fire({
          icon: 'success',
          title: '¡Bienvenido!',
          html: `Sesión iniciada para <b>${correo}</b>.<br><span style="color:#a1a1aa">Ingresando al panel...</span>`,
          timer: 1200,
          timerProgressBar: true,
          showConfirmButton: false,
          allowOutsideClick: false
        }).then(() => {
          this.router.navigateByUrl(this.destinoTrasLogin);
        });
      },
      error: (err: Error) => {
        this.enviando = false;
        this.errorMsg = err?.message ?? 'Credenciales incorrectas. Verifica e intenta nuevamente.';
        setTimeout(() => { this.errorMsg = ''; }, 5000);
      }
    });
  }

  irA(ruta: string) {
    this.router.navigate([ruta]);
  }
}
