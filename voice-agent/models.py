from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from num2words import num2words


def pesos_a_palabras(monto_cop: int) -> str:
    """Convierte un monto entero en COP a texto natural para pronunciación perfecta en TTS."""
    texto = num2words(monto_cop, lang="es")
    return f"{texto} pesos"


@dataclass
class DeudorCase:
    """Representa una fila del Excel diario proporcionado por Synerjoy."""

    id_obligacion: str
    cedula_ultimos_4: str
    nombre_deudor: str
    entidad_mandante: str
    producto: str
    dias_mora: int
    saldo_total_cop: int
    piso_minimo_quita_cop: int
    max_cuotas: int
    dias_max_promesa: int = 5

    @property
    def fecha_max_promesa(self) -> date:
        return date.today() + timedelta(days=self.dias_max_promesa)

    @property
    def descuento_max_porcentaje(self) -> int:
        if self.saldo_total_cop <= 0:
            return 0
        descuento = 1 - (self.piso_minimo_quita_cop / self.saldo_total_cop)
        return max(0, round(descuento * 100))

    @classmethod
    def demo_default(cls) -> "DeudorCase":
        """Caso ficticio por defecto para pruebas por micrófono en consola."""
        return cls(
            id_obligacion="OBL-2026-88412",
            cedula_ultimos_4="8912",
            nombre_deudor="Carlos Andrés Gómez",
            entidad_mandante="Banco Aliado",
            producto="Tarjeta de Crédito Clásica",
            dias_mora=38,
            saldo_total_cop=1_850_000,
            piso_minimo_quita_cop=1_480_000,  # Hasta 20% de descuento autorizado
            max_cuotas=3,
            dias_max_promesa=5,
        )


@dataclass
class CallState:
    """Estado mutable durante la llamada (accesible desde las tools determinísticas)."""

    deudor: DeudorCase
    identidad_verificada: bool = False
    intentos_verificacion: int = 0
    descuento_ofrecido: bool = False
    acuerdo_registrado: dict | None = None
    tipificacion_final: str | None = None
    resumen_final: str = ""
    historial_eventos: list[str] = field(default_factory=list)
