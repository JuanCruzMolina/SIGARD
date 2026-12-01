from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "SIGARD API"
    database_url: str = "sqlite:///./sigard_local.db"
    secret_key: str
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60
    cors_origins: str = "http://localhost:5173"
    auto_create_schema: bool = False
    admin_bootstrap_email: str | None = None
    admin_bootstrap_password: str | None = None
    report_retention_days: int = Field(default=180, ge=1)
    report_rate_limit: int = 5
    geocoding_rate_limit: int = 10
    admin_login_rate_limit: int = 5
    municipal_receiver_confirmed: bool = False
    # Public activity view: disabled unless a private authorization binds the package manifest.
    # Only the literal value "fixture" changes behaviour, and only to serve fictional data.
    sigard_public_activity: str | None = None
    public_activity_dir: str | None = None
    public_activity_authorization: str | None = None
    # Conteos públicos por barrio (Situación actual, Iteración D): apagados salvo el literal "fixture", que sirve
    # sólo conteos ficticios. Cualquier otro valor, incluido "real", queda apagado: no hay modo real implementado.
    sigard_public_neighborhood_counts: str | None = None
    # Umbral de publicación: por debajo de este número de casos el barrio se muestra como «Menos de N».
    # Mínimo 3: con U=2 «Menos de 2» equivale a exactamente 1 caso (conteo exacto publicado).
    sigard_public_min_count: int = Field(default=5, ge=3, le=50)

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @field_validator("secret_key")
    @classmethod
    def validate_secret_key(cls, value: str) -> str:
        if len(value) < 32 or value in {"development-only-change-me", "cambia_esto_por_una_clave_segura"}:
            raise ValueError("SECRET_KEY debe ser aleatoria, privada y tener al menos 32 caracteres")
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
