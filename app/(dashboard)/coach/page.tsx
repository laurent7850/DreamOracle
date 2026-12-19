"use client";

import { useState, useRef, useEffect } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import {
  Brain,
  Send,
  Loader2,
  Sparkles,
  Moon,
  Lock,
  Crown,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { VoiceRecorder } from "@/components/ui/VoiceRecorder";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
}

const SUGGESTED_QUESTIONS = [
  "Quels patterns récurrents vois-tu dans mes rêves ?",
  "Que signifie le symbole de l'eau dans mes rêves ?",
  "Comment mieux me souvenir de mes rêves ?",
  "Pourquoi je fais souvent des rêves lucides ?",
];

const RESTART_GREETING = `🌙 Nouvelle conversation ! Comment puis-je t'aider à explorer tes rêves aujourd'hui ?`;

function welcomeGreeting(name: string | null | undefined): string {
  return `🌙 Bienvenue, ${name || "voyageur des rêves"} !

Je suis ton Dream Coach, ton guide personnel dans l'univers onirique. J'ai accès à ton journal de rêves et je peux t'aider à :

✨ Comprendre les patterns récurrents dans tes rêves
🔮 Décrypter la signification de tes symboles personnels
🌟 Améliorer ta capacité à te souvenir de tes rêves
💫 Explorer les messages de ton subconscient

Pose-moi une question sur tes rêves, ou choisis une suggestion ci-dessous !`;
}

// Called from event handlers only: reading the clock here keeps render pure.
function createMessage(role: Message["role"], content: string): Message {
  return { id: `${role}-${Date.now()}`, role, content };
}

export default function DreamCoachPage() {
  const { data: session } = useSession();
  // The exchanged messages; the greeting shown above them is derived below.
  const [conversation, setConversation] = useState<Message[]>([]);
  const [greeting, setGreeting] = useState<"welcome" | "restart">("welcome");
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [hasAccess, setHasAccess] = useState<boolean | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  // Check access on mount
  useEffect(() => {
    const checkAccess = async () => {
      try {
        const res = await fetch("/api/usage");
        const data = await res.json();
        setHasAccess(data.tier === "PREMIUM");
      } catch {
        setHasAccess(false);
      }
    };
    checkAccess();
  }, []);

  // The greeting opens every conversation; it is never sent to the API.
  const messages: Message[] = [
    {
      id: "greeting",
      role: "assistant",
      content: greeting === "welcome" ? welcomeGreeting(session?.user?.name) : RESTART_GREETING,
    },
    ...conversation,
  ];

  // Auto-scroll to bottom when the chat appears and when a message is added
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conversation, hasAccess]);

  const sendMessage = async (content: string) => {
    if (!content.trim() || isLoading) return;

    const userMessage = createMessage("user", content.trim());

    setConversation((prev) => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);

    try {
      const apiMessages = [...conversation, userMessage]
        .map((m) => ({
          role: m.role,
          content: m.content,
        }));

      const response = await fetch("/api/dream-coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiMessages }),
      });

      if (!response.ok) {
        const error = await response.json();
        if (error.upgradeRequired) {
          toast({
            title: "Fonctionnalité Oracle+",
            description: "Le Dream Coach est réservé aux abonnés Oracle+.",
            variant: "destructive",
          });
          return;
        }
        throw new Error(error.error);
      }

      const data = await response.json();

      const assistantMessage = createMessage("assistant", data.response);

      setConversation((prev) => [...prev, assistantMessage]);
    } catch (error) {
      console.error("Chat error:", error);
      toast({
        title: "Erreur",
        description: "Impossible d'envoyer le message. Réessaie.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  const resetConversation = () => {
    setConversation([]);
    setGreeting("restart");
  };

  // Loading state
  if (hasAccess === null) {
    return (
      <div className="max-w-4xl mx-auto flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-8 h-8 animate-spin text-mystic-400" />
      </div>
    );
  }

  // No access - upgrade prompt
  if (!hasAccess) {
    return (
      <div className="max-w-2xl mx-auto px-3 sm:px-4 md:px-0">
        <Card className="glass-card border-mystic-700/30 overflow-hidden">
          <div className="bg-gradient-to-br from-gold/20 via-mystic-800/50 to-purple-900/30 p-8 text-center">
            <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-gold/20 flex items-center justify-center">
              <Lock className="w-10 h-10 text-gold" />
            </div>
            <h1 className="font-display text-3xl text-lunar mb-3">
              Dream Coach
            </h1>
            <p className="text-mystic-300 mb-6 max-w-md mx-auto">
              Ton guide personnel pour explorer et comprendre tes rêves.
              Disponible exclusivement avec l&apos;abonnement Oracle+.
            </p>

            <div className="bg-mystic-900/50 rounded-lg p-6 mb-6 text-left">
              <h3 className="text-gold font-semibold mb-3 flex items-center gap-2">
                <Sparkles className="w-5 h-5" />
                Avec Dream Coach, tu peux :
              </h3>
              <ul className="space-y-2 text-mystic-300">
                <li className="flex items-center gap-2">
                  <Moon className="w-4 h-4 text-mystic-400" />
                  Découvrir les patterns récurrents dans tes rêves
                </li>
                <li className="flex items-center gap-2">
                  <Brain className="w-4 h-4 text-mystic-400" />
                  Comprendre tes symboles personnels
                </li>
                <li className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-mystic-400" />
                  Recevoir des conseils pour mieux rêver
                </li>
              </ul>
            </div>

            <Link href="/pricing">
              <Button className="bg-gradient-to-r from-gold to-amber-500 text-night font-semibold hover:from-gold/90 hover:to-amber-500/90">
                <Crown className="w-4 h-4 mr-2" />
                Passer à Oracle+
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-4 md:px-0 flex flex-col h-[calc(100vh-10rem)] sm:h-[calc(100vh-8rem)]">
      {/* Header */}
      <div className="flex items-center justify-between mb-3 sm:mb-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="p-1.5 sm:p-2 rounded-full bg-gradient-to-br from-gold/30 to-purple-600/30">
            <Brain className="w-5 h-5 sm:w-6 sm:h-6 text-gold" />
          </div>
          <div>
            <h1 className="font-display text-xl sm:text-2xl text-lunar">Dream Coach</h1>
            <p className="text-xs sm:text-sm text-mystic-400 hidden sm:block">
              Ton guide personnel des rêves
            </p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={resetConversation}
          className="text-mystic-400 hover:text-mystic-200 px-2 sm:px-3"
        >
          <RefreshCw className="w-4 h-4 sm:mr-2" />
          <span className="hidden sm:inline">Nouvelle conversation</span>
        </Button>
      </div>

      {/* Messages */}
      <Card className="glass-card border-mystic-700/30 flex-1 overflow-hidden flex flex-col min-h-0">
        <CardContent className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 sm:space-y-4">
          {messages.map((message) => (
            <div
              key={message.id}
              className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[90%] sm:max-w-[85%] rounded-2xl px-3 sm:px-4 py-2 sm:py-3 ${
                  message.role === "user"
                    ? "bg-indigo-600 text-white rounded-br-md"
                    : "bg-mystic-800/70 text-mystic-100 rounded-bl-md"
                }`}
              >
                {message.role === "assistant" && (
                  <div className="flex items-center gap-2 mb-1.5 sm:mb-2 text-gold text-xs sm:text-sm">
                    <Sparkles className="w-3 h-3 sm:w-4 sm:h-4" />
                    <span className="font-medium">Oracle</span>
                  </div>
                )}
                <p className="whitespace-pre-wrap text-xs sm:text-sm leading-relaxed">
                  {message.content}
                </p>
              </div>
            </div>
          ))}

          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-mystic-800/70 rounded-2xl rounded-bl-md px-4 py-3">
                <div className="flex items-center gap-2 text-mystic-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="text-sm">Oracle réfléchit...</span>
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </CardContent>

        {/* Suggested questions */}
        {messages.length <= 1 && (
          <div className="px-3 sm:px-4 pb-2">
            <p className="text-xs text-mystic-500 mb-2">
              Suggestions :
            </p>
            <div className="flex flex-wrap gap-1.5 sm:gap-2">
              {SUGGESTED_QUESTIONS.map((q, i) => (
                <button
                  key={i}
                  onClick={() => sendMessage(q)}
                  disabled={isLoading}
                  className="text-[10px] sm:text-xs px-2 sm:px-3 py-1 sm:py-1.5 rounded-full bg-mystic-800/50 text-mystic-300 hover:bg-mystic-700/50 transition-colors disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Input */}
        <form
          onSubmit={handleSubmit}
          className="p-2 sm:p-4 border-t border-mystic-700/30"
        >
          <div className="flex gap-1.5 sm:gap-2 items-center">
            <VoiceRecorder
              onTranscript={(text) => setInput(prev => prev ? `${prev} ${text}` : text)}
              disabled={isLoading}
              className="rounded-full shrink-0"
            />
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Pose une question..."
              disabled={isLoading}
              className="flex-1 min-w-0 bg-mystic-900/50 border border-mystic-700/50 rounded-full px-3 sm:px-4 py-2 text-sm sm:text-base text-lunar placeholder-mystic-500 focus:outline-none focus:ring-2 focus:ring-gold/50 disabled:opacity-50"
            />
            <Button
              type="submit"
              disabled={!input.trim() || isLoading}
              size="icon"
              aria-label="Envoyer le message"
              className="rounded-full bg-gold hover:bg-gold/90 text-night shrink-0 w-9 h-9 sm:w-10 sm:h-10"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
