import { useState } from "react";
import { useAuth } from "@/contexts/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Coffee } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ABOUT_LINE, SOFTWARE_NAME } from "@/lib/release";

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { login } = useAuth();
  const { toast } = useToast();
  // Build 14: why this login was signed out (its role was switched off), left by the auth context
  const [note] = useState(() => { const n = sessionStorage.getItem("lhc_signin_note"); sessionStorage.removeItem("lhc_signin_note"); return n; });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      await login({ username, password });
    } catch (err) {
      const d = (err as { data?: { roleOff?: boolean; disabled?: boolean; error?: string } } | null)?.data;
      toast({
        title: "Login Failed",
        description: (d?.roleOff || d?.disabled) && d.error ? d.error : "Invalid username or password.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md shadow-xl border-primary/20">
        <CardHeader className="space-y-1 flex flex-col items-center text-center pb-8">
          <img src="/Sulimha_Durbar_Logo.png" alt="Sulimha Durbar, Hotel & Museum" width={200} height={200} className="w-50 h-50 rounded-full object-cover mb-4 dark:ring-1 dark:ring-border dark:brightness-90" />
          <CardDescription className="text-base text-muted-foreground">
            Sign in to {SOFTWARE_NAME}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {note && <p role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 text-pretty">{note}</p>}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="username">Username</Label>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="h-12"
                placeholder="Enter your username"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-12"
                placeholder="Enter your password"
              />
            </div>
            <Button
              type="submit"
              className="w-full h-12 text-base font-semibold"
              disabled={isLoading}
            >
              {isLoading ? "Signing in..." : "Sign In"}
            </Button>
          </form>
        </CardContent>
      </Card>
      <p className="fixed bottom-3 inset-x-0 text-center text-xs text-muted-foreground px-4">{ABOUT_LINE}</p>
    </div>
  );
}
