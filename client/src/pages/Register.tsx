import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ShieldAlert, ArrowLeft } from "lucide-react";

export default function Register() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center p-4">
      <Card className="w-full max-w-md shadow-xl border-t-4 border-t-amber-500">
        <CardHeader className="space-y-2 text-center">
          <div className="flex justify-center mb-1">
            <div className="h-12 w-12 rounded-full bg-amber-100 flex items-center justify-center text-amber-600">
              <ShieldAlert className="h-6 w-6" />
            </div>
          </div>
          <CardTitle className="text-xl font-bold">Registro Público Deshabilitado</CardTitle>
        </CardHeader>
        <CardContent className="text-center text-sm text-slate-600 space-y-2">
          <p>
            Por seguridad del sistema en producción, las cuentas de personal solo pueden ser creadas por un{" "}
            <strong>Administrador</strong> desde el módulo <strong>Usuarios &amp; Permisos</strong>.
          </p>
        </CardContent>
        <CardFooter className="flex justify-center border-t p-4">
          <Link href="/login">
            <Button className="gap-2">
              <ArrowLeft className="h-4 w-4" />
              Volver al Inicio de Sesión
            </Button>
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
