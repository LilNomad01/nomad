import { user } from "../lib/server";
import Console from "./console";
import Login from "./login";
export const dynamic = "force-dynamic";
export default async function Page() { return (await user()) ? <Console /> : <Login />; }
