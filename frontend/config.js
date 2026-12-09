// Switch USE_MOCK to false when pointing at the live Flask backend
export const config = {
  API_BASE_URL: "http://localhost:8000/api",
  USE_MOCK: false,
  PUBLIC_REFRESH_SECONDS: 30,
};
