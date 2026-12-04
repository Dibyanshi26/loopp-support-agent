from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file="../.env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: str = "development"
    port: int = 8000
    cors_origins: str = "http://localhost:3000"

    database_url: str = "postgresql://postgres:postgres@localhost:5432/loopp_support"

    openai_api_key: str = ""
    llm_model_large: str = "gpt-6.2-sol"
    llm_model_small: str = "gpt-6-luna"
    embedding_model: str = "text-embedding-3-small"

    deepgram_api_key: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


settings = Settings()
